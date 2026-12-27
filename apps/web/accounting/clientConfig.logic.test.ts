import { test, assert } from "vite-plus/test";
import { clientConfig } from "./assistant/clientConfig.ts";

const id = "00000000-0000-4000-8000-000000000001";
const config = (client: "desktop" | "vscode", enabled: boolean) =>
  JSON.parse(
    clientConfig(client, id, "43771", "C:/Program Files/node.exe", "C:/Raven/adapter.mjs", enabled),
  );

test("protected VS Code setup references a company-specific masked input", () => {
  const { inputs, servers } = config("vscode", true);
  const server = servers["raven-" + id];
  assert.equal(server.type, "stdio");
  assert.equal(inputs[0].type, "promptString");
  assert.equal(inputs[0].password, true);
  assert.equal(inputs[0].id, "raven-key-" + id);
  assert.equal(server.env.RAVEN_ACCESS_KEY, "${input:" + inputs[0].id + "}");
});

test("desktop and open local configurations omit secrets and prompts", () => {
  for (const file of [config("desktop", true), config("desktop", false), config("vscode", false)]) {
    assert.equal(file.inputs, undefined);
    const server = (file.mcpServers ?? file.servers)["raven-" + id];
    assert.deepEqual(server.env, { AARA_COMPANY_ID: id, RAVEN_PORT: "43771" });
    assert.equal(server.command, "C:/Program Files/node.exe");
    assert.deepEqual(server.args, ["C:/Raven/adapter.mjs"]);
  }
});
