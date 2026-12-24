export function withSafeDatabaseSsl(
  connectionString: string,
  nodeEnv: string,
): string {
  const url = new URL(connectionString);
  const sslMode = url.searchParams.get("sslmode")?.toLowerCase();
  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const isLocalHost = ["localhost", "127.0.0.1", "::1"].includes(hostname);

  if (sslMode === "disable" && isLocalHost && nodeEnv !== "production") {
    return url.toString();
  }

  if (sslMode && !["require", "verify-full"].includes(sslMode)) {
    throw new Error("Database connections must use a secure SSL mode");
  }

  if (!sslMode) {
    url.searchParams.set(
      "sslmode",
      isLocalHost && nodeEnv !== "production" ? "disable" : "require",
    );
  }

  return url.toString();
}
