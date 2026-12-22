import path from "node:path";
import node from "@astrojs/node";
import react from "@astrojs/react";
import auditLog from "@emdash-cms/plugin-audit-log";
import { defineConfig, fontProviders } from "astro/config";
import emdash, { local } from "emdash/astro";
import { sqlite } from "emdash/db";
import { Features } from "lightningcss";

const dataDir = path.resolve(process.env.EMDASH_DATA_DIR ?? ".");
const dbPath = process.env.EMDASH_DB_PATH ?? path.join(dataDir, "data.db");
const uploadsDir =
	process.env.EMDASH_UPLOADS_DIR ?? path.join(dataDir, "uploads");
const dbUrl = dbPath === ":memory:" ? dbPath : `file:${dbPath}`;

export default defineConfig({
	output: "server",
	adapter: node({
		mode: "standalone",
	}),
	// Example: allowed domains for reverse proxy
	// security: {
	// 	allowedDomains: [
	// 		{ hostname: "emdash.local", protocol: "http" },
	// 		{ hostname: "emdash.local", protocol: "https" },
	// 	],
	// },
	image: {
		layout: "constrained",
		responsiveStyles: true,
	},
	vite: {
		css: {
			// Keep light-dark() native so the footer theme switcher works in
			// production. For older browsers, Lightning CSS otherwise rewrites it
			// into variables that follow only prefers-color-scheme.
			lightningcss: { exclude: Features.LightDark },
		},
	},
	integrations: [
		react(),
		emdash({
			database: sqlite({ url: dbUrl }),
			storage: local({
				directory: uploadsDir,
				baseUrl: "/_emdash/api/media/file",
			}),
			plugins: [auditLog],
			// HTTPS reverse proxy: uncomment so passkey verify matches browser origin
			// passkeyPublicOrigin: "https://emdash.local:8443",
		}),
	],
	fonts: [
		{
			provider: fontProviders.google(),
			name: "Inter",
			cssVariable: "--font-body",
			weights: [400, 500, 600, 700],
			fallbacks: ["sans-serif"],
		},
		{
			provider: fontProviders.google(),
			name: "JetBrains Mono",
			cssVariable: "--font-mono",
			weights: [400, 500],
			fallbacks: ["monospace"],
		},
	],
	devToolbar: { enabled: false },
	// Example: allowed hosts for reverse proxy
	// vite: {
	// 	server: {
	// 		allowedHosts: ["emdash.local"],
	// 	},
	// },
});
