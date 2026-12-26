// Checks the Meko key and datapack in the environment, and prints the tools this account has.
// Run: bun --env-file=.env scripts/meko-check.ts [--schemas]
import { Meko } from "../src/meko";

const meko = new Meko({ apiKey: process.env.MEKO_API_KEY ?? "", datapackId: process.env.MEKO_DATAPACK_ID ?? "" });
const tools = await meko.tools();
console.log(`Connected. ${tools.length} tools:`);
for (const t of tools) console.log(process.argv.includes("--schemas") ? JSON.stringify({ name: t.name, input: t.inputSchema }) : `  ${t.name}`);
if (process.env.MEKO_DATAPACK_ID) console.log("Datapack:", JSON.stringify(await meko.call("datapack_describe")));
else console.log("Datapacks:", JSON.stringify(await meko.call("datapack_list", { datapack_id: undefined })));
