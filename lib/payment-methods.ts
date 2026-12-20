/**
 * How a traveller pays on the two checkout pages, said once for every surface an AI assistant reads: llms.txt and
 * llms-full.txt, the agent tools (WebMCP in the browser and the /mcp connector) and /connect.
 *
 * The checkout shows Apple Pay, Google Pay and Link above the card fields, each only where the browser offers it
 * (components/checkout/one-page/DeferredPaymentPanel), and the server mints the PaymentIntent with automatic payment
 * methods. Until Dec 12 2026 llms.txt said "cards and Apple Pay", the in-browser booking tools "by card or Apple Pay",
 * and the connector and /connect named all four: an assistant reading one of them told a traveller less than checkout
 * takes. A phrase, so it reads after "pays" or "paid": "pays there, by card, or with ...".
 */
export const PAYMENT_METHODS = 'by card, or with Apple Pay, Google Pay or Link where the device offers them'
