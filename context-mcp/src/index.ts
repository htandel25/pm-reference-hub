#!/usr/bin/env node
// Project Context connector: a local MCP server over stdio, for the Claude desktop app (as a .mcpb
// extension) and Claude Code (`claude mcp add`). stdout carries the protocol, so nothing else may print there.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.js';

console.log = console.error;
console.info = console.error;

const server = createServer();
await server.connect(new StdioServerTransport());
