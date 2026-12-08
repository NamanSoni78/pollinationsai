// Adapted from Sugamdeol’s #17825.
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { z } from "zod";
import { getText } from "../fetch.js";

const array = (value) =>
    value === undefined ? [] : Array.isArray(value) ? value : [value];
const text = (value) => (typeof value === "string" ? value : value?.["#text"]);
// Keep inline Atom XHTML in document order: escape its child markup so the
// parser returns it as one text value instead of a key-ordered object.
const escapeXmlText = (value) =>
    value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// A tag longer than this is not a tag, and a feed with more than this many
// inline XHTML blocks is not a feed but a flood: both bounds keep one
// marker from turning the scan into a scan of the whole input (the
// feed_discover bounds convention).
const MAX_TAG_LENGTH = 2048;
const MAX_CONTENT_TAGS = 200;
// Scan for the blocks linearly, not with one whole-document regex: a page
// of unclosed <content> markers (inside comments or CDATA, which pass XML
// validation) makes the lazy [\s\S]*? middle of the original regex scan to
// EOF once per marker — quadratic at the 512 KiB fetch cap (measured
// ~1.9 s per call). Each step advances to the next marker, the closing
// tag is looked up once per block, and once a closing search reaches EOF
// without finding one, no later marker can have one either (monotonic
// positions), so the search stops — the whole walk is linear in the input.
const escapeInlineXhtml = (xml) => {
    let out = "";
    let index = 0;
    let blocks = 0;
    let closeExhausted = false;
    for (const match of xml.matchAll(/<content\b/gi)) {
        if (match.index < index) continue;
        if (blocks >= MAX_CONTENT_TAGS) break;
        const tagEnd = xml.indexOf(">", match.index + match[0].length);
        if (tagEnd < 0 || tagEnd - match.index >= MAX_TAG_LENGTH) continue;
        const open = xml.slice(match.index, tagEnd + 1);
        if (open.endsWith("/>")) continue; // self-closing: no inner content
        if (!/\btype\s*=\s*(["'])xhtml\1/i.test(open)) continue;
        const close = closeExhausted
            ? -1
            : xml.indexOf("</content>", tagEnd + 1);
        if (close < 0) {
            // No closing tag anywhere after this point in the document.
            closeExhausted = true;
            continue;
        }
        out += xml.slice(index, match.index);
        out += open + escapeXmlText(xml.slice(tagEnd + 1, close)) + "</content>";
        index = close + "</content>".length;
        blocks += 1;
    }
    return out + xml.slice(index);
};
const cutCharacters = (value, limit) => {
    const characters = [...value];
    return characters.length > limit
        ? characters.slice(0, limit).join("")
        : value;
};
const parser = new XMLParser({
    ignoreAttributes: false,
    parseTagValue: false,
    parseAttributeValue: false,
    removeNSPrefix: true,
    // Also decodes numeric references such as &#8217;, which WordPress feeds
    // use for apostrophes and quotes.
    htmlEntities: true,
});
const xmlBase = (element, fallback) => {
    const declared = element?.["@_base"] ?? element?.["@_xml:base"];
    try {
        return declared ? new URL(declared, fallback).href : fallback;
    } catch {
        return fallback;
    }
};
const link = (value, base) => {
    const selected = array(value).find(
        (v) =>
            typeof v === "string" || !v["@_rel"] || v["@_rel"] === "alternate",
    );
    const href = typeof selected === "string" ? selected : selected?.["@_href"];
    if (!href) return undefined;
    try {
        const url = new URL(href, xmlBase(selected, base));
        return ["http:", "https:"].includes(url.protocol)
            ? url.href
            : undefined;
    } catch {
        return undefined;
    }
};

export function parseFeed(xml, base, limit) {
    if (
        /<!DOCTYPE|<!ENTITY/i.test(xml) ||
        XMLValidator.validate(xml) !== true
    ) {
        throw new Error(
            "Feed must be valid XML without DTDs or custom entities.",
        );
    }
    const parsed = parser.parse(escapeInlineXhtml(xml));
    // RSS 1.0 (RDF) keeps the channel and its items as separate children of
    // the RDF root; feed_discover already recognizes the format.
    const rdf = parsed.RDF;
    const root = parsed.rss?.channel ?? parsed.feed ?? rdf?.channel;
    if (!root) throw new Error("Response is not an RSS 1.0/2.0 or Atom feed.");
    const rootBase = xmlBase(root, xmlBase(parsed.rss ?? rdf, base));
    const entries = array(root.item ?? root.entry ?? rdf?.item);
    return {
        title: text(root.title),
        link: link(root.link, rootBase),
        entries: entries.slice(0, limit).map((entry) => ({
            title: text(entry.title),
            link: link(entry.link, xmlBase(entry, rootBase)),
            published: text(
                entry.pubDate ?? entry.date ?? entry.published ?? entry.updated,
            ),
            // Keep markup as data; do not promise an HTML sanitiser.
            summary: cutCharacters(
                text(
                    entry.description ??
                        entry.encoded ??
                        entry.summary ??
                        entry.content,
                ) ?? "",
                2000,
            ),
        })),
        more: entries.length > limit,
    };
}

export const feeds = [
    [
        "feed_read",
        "Read an RSS 1.0/2.0 or Atom feed in source order. Summaries may contain untrusted HTML, capped at 2,000 characters. No page scraping.",
        z.object({
            url: z.string().url().max(2048),
            limit: z.number().int().min(1).max(30).default(10),
        }),
        async ({ url, limit }) => {
            const result = await getText(url);
            return parseFeed(result.text, result.url, limit);
        },
    ],
];
