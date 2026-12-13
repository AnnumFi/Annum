#!/usr/bin/env node
// Runs the Annum MCP server over stdio. Settings: ANNUM_ENGINE_URL (the engine's API root), ANNUM_RPC_URL (optional).
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";

await createServer().connect(new StdioServerTransport());
