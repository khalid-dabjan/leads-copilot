import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const seedRecords = JSON.parse(readFileSync(fileURLToPath(new URL("../../../data/mock-crm-contacts.json", import.meta.url)), "utf8")) as unknown[];
