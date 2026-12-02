import dns from "node:dns";
import net from "node:net";

const fallbackResolver = new dns.Resolver();
fallbackResolver.setServers(["8.8.8.8", "1.1.1.1"]);

const ipv4Cache = new Map<string, { ip: string; expiresAt: number }>();

async function resolveIpv4(hostname: string): Promise<string> {
  if (net.isIP(hostname) !== 0) return hostname;

  const cached = ipv4Cache.get(hostname);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.ip;
  }

  try {
    const res = await dns.promises.lookup(hostname, { family: 4 });
    ipv4Cache.set(hostname, { ip: res.address, expiresAt: Date.now() + 60_000 });
    return res.address;
  } catch {
    const ips = await new Promise<string[]>((resolve, reject) => {
      fallbackResolver.resolve4(hostname, (err, addresses) => {
        if (err || !addresses || addresses.length === 0) {
          reject(err ?? new Error(`Could not resolve ${hostname}`));
          return;
        }
        resolve(addresses);
      });
    });
    const ip = ips[0]!;
    ipv4Cache.set(hostname, { ip, expiresAt: Date.now() + 60_000 });
    return ip;
  }
}

/**
 * Creates a net.Socket that resolves hostnames to IPv4 with a public DNS fallback
 * when the local Windows resolver drops CNAME/AAAA lookups for Neon endpoints.
 */
export function createResilientPgSocket(): net.Socket {
  const socket = new net.Socket();
  const originalConnect = socket.connect.bind(socket);

  socket.connect = ((...args: unknown[]) => {
    if (args.length >= 2 && typeof args[0] === "number" && typeof args[1] === "string") {
      const port = args[0];
      const host = args[1];
      const cb = typeof args[2] === "function" ? (args[2] as () => void) : undefined;

      void resolveIpv4(host)
        .then((ip) => {
          if (cb) {
            originalConnect(port, ip, cb);
          } else {
            originalConnect(port, ip);
          }
        })
        .catch((err) => {
          socket.destroy(err instanceof Error ? err : new Error(String(err)));
        });
      return socket;
    }

    return (originalConnect as (...a: unknown[]) => net.Socket)(...args);
  }) as net.Socket["connect"];

  return socket;
}
