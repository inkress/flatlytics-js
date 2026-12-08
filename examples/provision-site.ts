// Give one customer their own Flatlytics site.
// Run: FLATLYTICS_API_KEY=flk_... bun examples/provision-site.ts shop.example.com
import { Flatlytics } from "../src/index.js";

const flat = new Flatlytics({ apiKey: process.env.FLATLYTICS_API_KEY! });
const domain = process.argv[2] ?? "shop.example.com";

const { site, secretKey, snippet } = await flat.sites.create({ domain, timezone: "America/Jamaica" });

// The secret key is shown once. Save it with the customer's record now.
console.log("site id:   ", site.id);
console.log("secret key:", secretKey.slice(0, 10) + "… (store the full value)");
console.log("add this to the site's pages:\n" + snippet);

// Later, once the snippet is live:
const status = await flat.sites.installStatus(site.id);
console.log(status.receivedRecently ? "Events are arriving." : "Nothing yet. Check the snippet is on the page.");

const overview = await flat.stats.overview(site.id, { period: "30d" });
console.log(`${overview.visitors.value} visitors, bounce rate ${(overview.bounceRate.value * 100).toFixed(1)}%`);
