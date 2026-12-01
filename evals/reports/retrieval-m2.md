# Retrieval eval (soft queries)

Run 2026-12-01T09:30:26.546Z. Embedder: voyage-4, mcp-inventory over Postgres. Extractor: claude-haiku-5-5. 12 cases, 12 scored.

- **without**: default ranking (price band, move-in date, price).
- **with**: the case's query embedded as is; similarity buckets inside the price band (D21).
- **via extractor**: the query sent to the extractor as a lead message; its English softQuery is embedded and any structured filter it set (property type, near metro, pets, furnished) is applied, as in a real turn. Relevance is judged on the case's own hard filters.

## Summary

| Languages | Cases | precision@3 without | with | via extractor | hit@3 without | with | via extractor | best possible precision@3 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| all | 12 | 53% | 92% | 94% | 83% | 100% | 100% | 100% |
| en | 5 | 67% | 93% | 93% | 100% | 100% | 100% | 100% |
| ar | 4 | 58% | 100% | 100% | 75% | 100% | 100% | 100% |
| arabizi | 3 | 22% | 78% | 89% | 67% | 100% | 100% | 100% |

Query embeddings: 30 calls (17 ok), median 916 ms, $0.000005.
Extractor: 12 calls, $0.008941.

## Cases

| Case | Lang | Query | Structured equivalent | Survivors | Relevant | without | with | via extractor | Extractor output | Top 3 with (relevant *) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| sea-view-en | en | sea view | - | 21 | 7 | 67% | 100% | 100% | softQuery "sea view" | lst_0005*, lst_0117*, lst_0097* |
| sea-view-ar | ar | إطلالة على البحر | - | 21 | 7 | 67% | 100% | 100% | softQuery "sea view" | lst_0005*, lst_0117*, lst_0097* |
| golf-view-en | en | golf course view | - | 19 | 5 | 33% | 100% | 100% | softQuery "golf course view" | lst_0167*, lst_0126*, lst_0151* |
| burj-view-ar | ar | إطلالة على برج خليفة | - | 16 | 7 | 100% | 100% | 100% | softQuery "Burj Khalifa view" | lst_0001*, lst_0098*, lst_0080* |
| metro-ar | ar | قريب من المترو | nearMetro | 21 | 8 | 0% | 100% | 100% | no softQuery; nearMetro=true | lst_0057*, lst_0015*, lst_0070* |
| metro-arabizi | arabizi | 3ayez sha2a 2orayeba mn el metro | nearMetro | 20 | 11 | 0% | 100% | 100% | no softQuery; propertyTypes=apartment; nearMetro=true | lst_0132*, lst_0061*, lst_0080* |
| pets-en | en | we have a cat, it must be pet friendly | petsAllowed | 36 | 18 | 67% | 100% | 100% | no softQuery; petsAllowed=true | lst_0075*, lst_0195*, lst_0167* |
| furnished-arabizi | arabizi | 3ayzeen sha2a mafroosha | furnished | 31 | 16 | 33% | 67% | 100% | no softQuery; propertyTypes=apartment; furnished=true | lst_0145*, lst_0005, lst_0133* |
| gym-pool-arabizi | arabizi | lazem yekoon fi gym w pool fel building | - | 34 | 9 | 33% | 67% | 67% | softQuery "gym and pool" | lst_0165, lst_0052*, lst_0092* |
| private-garden-ar | ar | فيلا مع حديقة خاصة | - | 39 | 20 | 67% | 100% | 100% | softQuery "private garden"; propertyTypes=villa | lst_0122*, lst_0190*, lst_0180* |
| private-pool-en | en | villa with a private pool | - | 9 | 6 | 100% | 100% | 100% | softQuery "private pool"; propertyTypes=villa | lst_0178*, lst_0156*, lst_0047* |
| park-view-en | en | quiet place overlooking a park | - | 30 | 11 | 67% | 67% | 67% | softQuery "quiet, overlooking a park" | lst_0146*, lst_0064*, lst_0184 |
