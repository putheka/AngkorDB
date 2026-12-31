import type { Plugin } from "vite";

/**
 * Fails the build when the JavaScript a window reads before it can show anything grows past
 * `limit` bytes (ANG-242): the first file and everything it imports, not what is loaded later.
 *
 * Over the limit? Load the new part when it is needed (`lazy`, `import()`). Raise the limit only
 * for something every start needs.
 */
export function startBudget(limit: number): Plugin {
  const kb = (bytes: number) => `${Math.round(bytes / 1000)} KB`;
  return {
    name: "start-budget",
    apply: "build",
    generateBundle(_, bundle) {
      const sizes = new Map<string, number>();
      const visit = (file: string) => {
        const chunk = bundle[file];
        if (sizes.has(file) || chunk?.type !== "chunk") return;
        sizes.set(file, Buffer.byteLength(chunk.code));
        chunk.imports.forEach(visit);
      };
      for (const chunk of Object.values(bundle)) {
        if (chunk.type === "chunk" && chunk.isEntry) visit(chunk.fileName);
      }
      const total = [...sizes.values()].reduce((sum, size) => sum + size, 0);
      if (total === 0) this.error("Found no JavaScript that the window starts with.");
      if (total > limit) {
        const largest = [...sizes]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([file, size]) => `  ${kb(size)}  ${file}`);
        this.error(
          `The window starts with ${kb(total)} of JavaScript, the limit is ${kb(limit)} (vite.config.ts).\n${largest.join("\n")}`,
        );
      }
      this.info(`the window starts with ${kb(total)} of JavaScript (limit ${kb(limit)})`);
    },
  };
}

/** Fails the build when something that is only for `npm run dev` got into the app (ANG-143). */
export function noDevParts(): Plugin {
  return {
    name: "no-dev-parts",
    apply: "build",
    generateBundle(_, bundle) {
      const inside = Object.values(bundle).flatMap((chunk) =>
        chunk.type === "chunk" ? chunk.moduleIds.filter((id) => id.includes("/src/dev/")) : [],
      );
      if (inside.length > 0) {
        this.error(
          `These are only for dev mode, but the build has them:\n  ${inside.join("\n  ")}`,
        );
      }
    },
  };
}
