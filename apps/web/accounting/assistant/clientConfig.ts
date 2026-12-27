export type Client = "vscode" | "desktop";

// Deliberately accept only installation metadata. Secrets never enter the serializer.
export function clientConfig(
  client: Client,
  companyId: string,
  port: string,
  command: string,
  adapter: string,
  protectedAccess: boolean,
) {
  const prompt = client === "vscode" && protectedAccess;
  const inputId = "raven-key-" + companyId;
  const server = {
    ...(client === "vscode" ? { type: "stdio" } : {}),
    command,
    args: [adapter],
    env: {
      AARA_COMPANY_ID: companyId,
      RAVEN_PORT: port,
      ...(prompt ? { RAVEN_ACCESS_KEY: "${input:" + inputId + "}" } : {}),
    },
  };
  return JSON.stringify(
    {
      ...(prompt
        ? {
            inputs: [
              {
                id: inputId,
                type: "promptString",
                description: "Raven access key for " + companyId,
                password: true,
              },
            ],
          }
        : {}),
      [client === "vscode" ? "servers" : "mcpServers"]: { ["raven-" + companyId]: server },
    },
    null,
    2,
  );
}
