// How this process signs in to PostgreSQL.
//
// DATABASE_URL alone, with a password in it: local work and tests.
// DATABASE_URL without a password plus DATABASE_SECRET_ID: production. The secret in AWS Secrets
// Manager holds {"username", "password"}. It is read once, for the first connection, and kept in memory
// only. The function's configuration then holds no secret, and a new password needs no deploy.

import { Client, type PoolConfig } from "pg";

export interface Login {
  username: string;
  password: string;
}
export type ReadSecret = (id: string) => Promise<string | undefined>;

async function readFromSecretsManager(id: string): Promise<string | undefined> {
  // Loaded only when it is needed, so a local run never pays for it.
  const { GetSecretValueCommand, SecretsManagerClient } = await import("@aws-sdk/client-secrets-manager");
  const client = new SecretsManagerClient({
    maxAttempts: 2,
    // Two tries fit inside the pool's five seconds for a connection.
    requestHandler: { connectionTimeout: 1_000, requestTimeout: 2_000, throwOnRequestTimeout: true },
  });
  return (await client.send(new GetSecretValueCommand({ SecretId: id }))).SecretString;
}

export async function readLogin(id: string, read: ReadSecret = readFromSecretsManager): Promise<Login> {
  const text = await read(id);
  let value: Partial<Login> | null = null;
  try {
    value = JSON.parse(text ?? "");
  } catch {
    // The parser's own message would quote the secret.
  }
  if (!value || typeof value.username !== "string" || typeof value.password !== "string") {
    throw new Error(`secret ${id} does not hold a username and a password`);
  }
  return { username: value.username, password: value.password };
}

/** Host, port, database and user of a connection string. Its password, if any, is left behind. */
export function addressOf(url: string) {
  const { hostname, port, pathname, username } = new URL(url);
  return {
    host: hostname,
    port: Number(port || 5432),
    database: decodeURIComponent(pathname.slice(1)),
    user: decodeURIComponent(username),
  };
}

export function databaseConfig(env: Record<string, string | undefined> = process.env, read?: ReadSecret): PoolConfig {
  const url = env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL environment variable is not set");
  const id = env.DATABASE_SECRET_ID;
  if (!id) return { connectionString: url };

  let login: Promise<Login> | null = null;
  const forget = () => {
    login = null;
  };
  // pg calls this for every new connection. Connections that open together share one read.
  const password = async () => {
    login ??= readLogin(id, read);
    try {
      return (await login).password;
    } catch (error) {
      forget(); // a failed read is tried again by the next connection
      throw error;
    }
  };

  // A refused sign-in means that the password was changed: the next connection reads the secret again.
  // PostgreSQL says 28P01. PgBouncer, which stands in front of it in production, says 08P01.
  // pg asks for the password on an open connection, and leaves it open when that fails. The pool no
  // longer counts it then, so it is closed here.
  class LoginClient extends Client {
    override connect(): Promise<Client>;
    override connect(callback: ((error: Error) => void) | ((error: null, client: Client) => void)): void;
    override connect(callback?: ((error: Error) => void) | ((error: null, client: Client) => void)): Promise<Client> | void {
      const notice = (error: unknown) => {
        if (!error) return;
        if (["28P01", "08P01"].includes((error as { code?: string }).code ?? "")) forget();
        void this.end().catch(() => {});
      };
      if (callback) {
        return super.connect((error: Error) => {
          notice(error);
          (callback as (error: Error) => void)(error);
        });
      }
      return super.connect().catch((error: unknown) => {
        notice(error);
        throw error;
      });
    }
  }
  return { ...addressOf(url), password, Client: LoginClient as unknown as PoolConfig["Client"] };
}
