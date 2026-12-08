// Send an event from your server, for things the browser cannot see.
// Run: FLATLYTICS_SITE_KEY=fl_pub_... FLATLYTICS_SECRET_KEY=fl_sec_... bun examples/server-event.ts
import { Flatlytics } from "../src/index.js";

const server = Flatlytics.server({
  siteKey: process.env.FLATLYTICS_SITE_KEY!,
  secretKey: process.env.FLATLYTICS_SECRET_KEY!,
});

await server.track("order_placed", {
  url: "https://shop.example.com/checkout/done",
  props: { plan: "pro", total: 49 },
});
console.log("sent");
