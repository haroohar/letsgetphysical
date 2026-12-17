import { writeFileSync } from "node:fs";
import { renderReasonsMarkdown } from "../src/reasons.js";
writeFileSync(new URL("../docs/rejection-reasons.md", import.meta.url), renderReasonsMarkdown());
console.log("wrote docs/rejection-reasons.md");
