import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Listing } from "@lead-copilot/shared";
import { z } from "zod";

export const seedListings = z.array(Listing).parse(JSON.parse(readFileSync(fileURLToPath(new URL("../../../data/listings.json", import.meta.url)), "utf8")));
