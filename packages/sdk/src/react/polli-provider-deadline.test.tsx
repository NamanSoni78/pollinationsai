import { act, create } from "react-test-renderer";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAuth } from "./hooks.js";
import { PolliProvider } from "./PolliProvider.js";
import type { StorageAdapter } from "./storage.js";

const nativeTimeout = AbortSignal.timeout.bind(AbortSignal);

function memoryStorage(initial: Record<string, string> = {}) {
    const values = new Map(Object.entries(initial));
    return {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
        snapshot: () => Object.fromEntries(values),
    } satisfies StorageAdapter & { snapshot(): Record<string, string> };
}

function stubWindow(href: string) {
    const url = new URL(href);
    const win: Record<string, unknown> = {
        location: {
            href,
            hash: url.hash,
            pathname: url.pathname,
            search: url.search,
        },
        history: {
            replaceState: vi.fn(),
        },
    };
    vi.stubGlobal("window", win);
    return win;
}

describe("PolliProvider token-exchange deadline", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it("bounds the token exchange and surfaces a clean timeout error", async () => {
        // The 30s exchange deadline shrunk to 50ms so real-timer tests stay fast.
        vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) =>
            nativeTimeout(Math.min(ms, 50)),
        );
        stubWindow("https://app.example/?code=single-use&state=expected");
        const storage = memoryStorage({
            "polli:pk_test:oauth_state": "expected",
            "polli:pk_test:oauth_verifier": "v".repeat(64),
        });
        const fetchMock = vi.fn<typeof fetch>((_url, init) => {
            // A stalled token endpoint: only an abort can finish this request.
            return new Promise<Response>((_, reject) => {
                init?.signal?.addEventListener(
                    "abort",
                    () => reject(init.signal?.reason),
                    { once: true },
                );
            });
        });
        vi.stubGlobal("fetch", fetchMock);
        const auth: { current: ReturnType<typeof useAuth> | null } = {
            current: null,
        };

        function GrabAuth() {
            auth.current = useAuth();
            return null;
        }

        await act(async () => {
            create(
                <StrictMode>
                    <PolliProvider appKey="pk_test" storage={storage}>
                        <GrabAuth />
                    </PolliProvider>
                </StrictMode>,
            );
            await new Promise((resolve) => setTimeout(resolve, 150));
        });

        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [, request] = fetchMock.mock.calls[0];
        expect(request?.signal).toBeInstanceOf(AbortSignal);
        expect(auth.current?.error?.message).toBe(
            "Token exchange timed out after 30000ms",
        );
        expect(auth.current?.isHydrated).toBe(true);
        expect(auth.current?.apiKey).toBeNull();
        expect(storage.snapshot()).toEqual({});
    });
});
