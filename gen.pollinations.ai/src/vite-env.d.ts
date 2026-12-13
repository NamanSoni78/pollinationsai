declare module "*.md?raw" {
    const content: string;
    export default content;
}

declare module "*.svg?raw" {
    const content: string;
    export default content;
}

declare module "*.css?raw" {
    const content: string;
    export default content;
}

declare module "*.html?raw" {
    const content: string;
    export default content;
}

/**
 * Vite raw-text imports used by the source-pinning hardening tests, which
 * read sibling source files as strings because the workers test pool cannot
 * read arbitrary files off disk.
 */
declare module "*?raw" {
    const content: string;
    export default content;
}
