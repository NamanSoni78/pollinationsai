import { UpstreamError } from "@shared/error.ts";
import debug from "debug";
import { getImageEnv } from "../env.ts";

const logError = debug("pollinations:error");

const CONTENT_SAFETY_ENDPOINT =
    "https://myceli-prod-eastus.cognitiveservices.azure.com";
const CONTENT_SAFETY_TIMEOUT_MS = 10_000;
function buildResultFromCategories(
    categoriesAnalysis: Array<{ category: string; severity?: number }>,
): ContentSafetyResults {
    const violations: ContentViolation[] = [];

    for (const analysis of categoriesAnalysis) {
        const severity = analysis.severity ?? 0;
        if (severity >= SEVERITY_THRESHOLD) {
            violations.push({
                category: analysis.category as ContentViolationCategory,
                severity: severity as ContentViolationSeverity,
            });
        }
    }

    return {
        safe: violations.length === 0,
        violations,
        formattedViolations: formatViolations(violations),
    };
}

async function analyzeContent(
    path: string,
    body: object,
): Promise<ContentSafetyResults> {
    const apiKey = getImageEnv("AZURE_MYCELI_PROD_API_KEY");
    if (!apiKey) return SAFE_RESULT;

    try {
        const response = await fetch(
            `${CONTENT_SAFETY_ENDPOINT}${path}?api-version=2023-10-01`,
            {
                method: "POST",
                headers: {
                    "Ocp-Apim-Subscription-Key": apiKey,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify(body),
                redirect: "manual",
                signal: AbortSignal.timeout(CONTENT_SAFETY_TIMEOUT_MS),
            },
        );

        if (!response.ok) {
            await response.body?.cancel();
            console.error(
                "Azure Content Safety analysis error:",
                response.status,
            );
            return SAFE_RESULT;
        }

        const data = (await response.json()) as {
            categoriesAnalysis?: Array<{
                category: string;
                severity?: number;
            }>;
        };
        return buildResultFromCategories(data.categoriesAnalysis || []);
    } catch {
        console.error("Azure Content Safety analysis failed");
        return SAFE_RESULT;
    }
}

export async function analyzeTextSafety(
    text: string,
): Promise<ContentSafetyResults> {
    return analyzeContent("/contentsafety/text:analyze", { text });
}

export async function analyzeImageSafety(
    imageData: Buffer | string,
): Promise<ContentSafetyResults> {
    const content = Buffer.isBuffer(imageData)
        ? imageData.toString("base64")
        : imageData;
    return analyzeContent("/contentsafety/image:analyze", {
        image: { content },
    });
}

export async function requireSafePrompt(prompt: string): Promise<void> {
    const promptSafetyResult = await analyzeTextSafety(prompt);
    if (!promptSafetyResult.safe) {
        logError("Azure Content Safety rejected prompt");
        throw UpstreamError.fromProvider(400, {
            message: `Prompt contains unsafe content: ${promptSafetyResult.formattedViolations}`,
        });
    }
}
