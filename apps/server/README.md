# DSUnit Server (`apps/server`)

v0.1 target runtime:
- **HTTP/API:** Hono (Node.js)
- **OCPP 1.6J Gateway:** Native `ws` WebSocket server (`wss://ws.dsunit.com/ocpp/1.6/{org}/{cp_id}`)
- **Database:** Drizzle ORM (SQLite WAL by default for zero-config self-hosting; PostgreSQL for hosted scale)
- **Sandbox Features:** Real-time SSE trace stream, AJV JSON Schema validator, chaos fault injection
