import { writeFileSync } from "node:fs"
import { compile } from "xmachina/compiler"
import { review } from "./review.ts"

const { machine, bindings } = compile(review)
const json = JSON.stringify(machine, null, 2)
writeFileSync(new URL("./machine.json", import.meta.url), json + "\n")
console.log(json)
console.error(
  `Saved examples/machine.json. ${Object.keys(bindings).length} callbacks kept in memory.`,
)
