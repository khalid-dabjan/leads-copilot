/**
 * MCP server over listings (M2). Tools: search_listings, get_listing, list_communities, list_buildings.
 * Hard filters in SQL, ranking with the shared rankListings. See docs/DECISIONS.md D4, D16, D21.
 */
export { createInventoryServer, SERVER_NAME } from "./server.js";
export { createPgInventory, hardFilters, type InventoryBackend } from "./repo.js";
export { connectDb, type Db } from "./db.js";
export { migrate } from "./migrate.js";
export { loadSeed } from "./seed.js";
export { staleEmbeddings, storeEmbeddings, type StoredEmbedding } from "./embeddings-store.js";
export { insertRunLogs } from "./runs.js";
export { embedListings, type EmbedSummary } from "./embed-listings.js";
