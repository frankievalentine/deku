import { Hono } from "hono";

const app = new Hono();

app.get("/", (c) =>
  c.json({
    app: "hono",
    message: "Deku Hono starter"
  })
);

app.get("/health", (c) => c.json({ status: "ok" }));

// Bun serves the default export.
export default {
  port: Number(process.env.PORT || 3000),
  fetch: app.fetch
};
