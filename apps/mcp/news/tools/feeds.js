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
// Escape by scanning, not by one regex pass: the lazy ([\s\S]*?) of a single
// expression rescans to end-of-input for every <content type="xhtml"> whose
// </content> never appears, which is quadratic. A valid feed can carry
// thousands of such markers inside a CDATA section (the XML validator sees
// opaque text) within the 512 KiB fetch cap: ~24k markers pinned the
// isolate for seconds and exhausted the heap on the regex version. Here
// each open pays one forward search, and the first open without a close
// ends the scan — no close after it means no close for any later open.
const escapeInlineXhtml = (xml) => {
    const open = /<content\b[^>]*\btype\s*=\s*["']xhtml["'][^>]*?(?<!\/)>/gi;
    // Global so exec honours lastIndex; the close search starts at this
    // open's end and only ever moves forward. A close before this open
    // belongs to an earlier pair, never to this one.
    const close = /<\/content>/gi;
    let out = "";
    let copied = 0;
    for (let match; (match = open.exec(xml)) !== null; ) {
        const innerStart = match.index + match[0].length;
        close.lastIndex = innerStart;
        const end = close.exec(xml);
        if (!end || end.index < innerStart) break;
        const inner = xml.slice(innerStart, end.index);
        out += xml.slice(copied, innerStart) + escapeXmlText(inner) + end[0];
        copied = end.index + end[0].length;
        open.lastIndex = copied;
    }
    return copied === 0 ? xml : out + xml.slice(copied);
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
