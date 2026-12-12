// Offline stub for the `eventsource-parser` npm dependency, used only to
// bundle packages/sdk/src/client.ts with esbuild without network access:
//
//   esbuild packages/sdk/src/client.ts --bundle --format=esm --platform=node \
//     --alias:eventsource-parser=./packages/sdk/test/stubs/eventsource-parser.mjs \
//     --outfile=/tmp/sdkclient.mjs
//
// The parser is only used by the SDK's chat-streaming code paths, which this
// test suite never exercises. It is never invoked by any code path under test
// except the top-level `import` statement itself.

export function createParser() {
    // Minimal no-op parser: returns a function that ignores every event.
    return (event) => {
        void event;
    };
}

export default { createParser };
