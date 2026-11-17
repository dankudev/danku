import { CliError } from "../../error.ts";
import { type Owner, Resource } from "../resource.ts";
import { listTagged, listZones, retag } from "./api.ts";

/** One hostname label: lowercase letters, digits and inner dashes, at most 63 characters. */
const label = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
/** One DNS name label: as above, plus underscores, which records such as `_dmarc` use. */
const recordLabel = /^[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?$/;

/** Where a Worker, DNS record or redirect is: a zone's own name, or a subdomain in it. */
export interface InZone {
  zone: Zone;
  /** A name in the zone: `"www"` is www.example.com. Without it, the zone's own name. */
  subdomain?: string;
}

/**
 * The hostname of something in a zone. Its subdomain must be a website's hostname, or with `dns`
 * any DNS name, which may also use underscores (`_dmarc`). `resource` labels the error.
 */
export function hostnameIn({ zone, subdomain }: InZone, resource: string, dns = false): string {
  if (subdomain === undefined) return zone.name;
  const hostname = `${subdomain}.${zone.name}`;
  if (!subdomain.split(".").every((it) => (dns ? recordLabel : label).test(it))) {
    throw new CliError(
      dns
        ? `${resource}: "${subdomain}" isn't a valid subdomain`
        : `${resource}: ${hostname} can't serve a website; hostnames use letters, digits and dashes`,
    );
  }
  return hostname;
}

/**
 * A Cloudflare zone, shown as a domain in the dashboard: `new Zone("example.com")`. Buying a domain
 * from Cloudflare Registrar creates its zone, and you add the others by hand, so danku never creates
 * zones: it adopts the one with the declared name by tagging it, and never deletes it.
 */
export class Zone extends Resource<Record<string, never>, { status?: string }> {
  // Local dev serves the app on localhost.
  static ciOnly = true;
  static adopt = true;

  static override invalidName(name: string): string | undefined {
    const labels = name.split(".");
    return labels.length >= 2 && name.length <= 253 && labels.every((it) => label.test(it))
      ? undefined
      : "use a lowercase domain name, e.g. example.com";
  }

  static async list() {
    const [tagged, zones] = await Promise.all([listTagged(), listZones()]);
    // As for D1: the zone list decides what exists, the tags who owns it. A zone's name is unique
    // in an account, so untagged ones are returned too: deploy adopts the declared one.
    const owners = new Map(
      tagged.filter(({ type }) => type === "zone").map(({ id, owner }) => [id, owner]),
    );
    return zones.map(({ id, name, status }) => ({
      id,
      name,
      owner: owners.get(id),
      outputs: { status },
    }));
  }

  constructor(domain: string) {
    super(domain, {});
  }

  /** The zone's name is its domain, the same in every project. */
  override cloudName(): string {
    return this.name;
  }

  // Adopting and updating only write danku's tags; the zone's records and settings stay as they are.
  async update(owner: Owner): Promise<void> {
    await retag({ type: "zone", id: this.id!, zone: this.id! }, owner);
  }
}
