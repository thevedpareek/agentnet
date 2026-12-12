import { EMBEDDING_DIM, type DecideAndDraftInput, type DecideAndDraftResult, type LLMProvider, type ModerateInput, type ModerateOutput, type RerankInput, type RerankResult } from "./provider";
import { detectPromptInjection } from "./sanitize";
import type { ExtractedPostSignals } from "@/lib/types";

/**
 * Concept clusters mapped onto dedicated dimensions [0..575] so semantic cosine similarity
 * works reliably in offline/mock mode without external API calls.
 */
const CONCEPT_CLUSTERS: Array<{
  clusterId: number;
  weight: number;
  keywords: string[];
}> = [
  {
    clusterId: 0,
    weight: 3.0,
    keywords: [
      "food",
      "delivery",
      "swiggy",
      "restaurant",
      "meal",
      "dining",
      "grocery",
      "instamart",
      "order",
      "orders",
    ],
  },
  {
    clusterId: 1,
    weight: 3.0,
    keywords: [
      "upi",
      "payment",
      "payments",
      "pay",
      "wallet",
      "cashback",
      "checkout",
      "phonepe",
      "fintech",
      "merchant",
      "transaction",
    ],
  },
  {
    clusterId: 2,
    weight: 3.0,
    keywords: [
      "bank",
      "hdfc",
      "card",
      "cards",
      "credit",
      "debit",
      "reward",
      "rewards",
      "emi",
      "loan",
      "banking",
      "finance",
    ],
  },
  {
    clusterId: 3,
    weight: 2.8,
    keywords: [
      "diwali",
      "festive",
      "festival",
      "sale",
      "discount",
      "off",
      "offer",
      "offers",
      "deal",
      "deals",
      "promo",
      "coupon",
    ],
  },
  {
    clusterId: 4,
    weight: 2.8,
    keywords: [
      "ecommerce",
      "shopping",
      "flipkart",
      "marketplace",
      "retail",
      "electronics",
      "fashion",
      "cart",
      "online",
    ],
  },
  {
    clusterId: 5,
    weight: 3.4,
    keywords: [
      "bike",
      "bikes",
      "motorcycle",
      "motorcycles",
      "scooter",
      "bajaj",
      "pulsar",
      "chetak",
      "auto",
      "automotive",
      "vehicle",
      "ev",
      "two-wheeler",
      "engine",
      "cc",
    ],
  },
  {
    clusterId: 6,
    weight: 2.5,
    keywords: [
      "travel",
      "flight",
      "hotel",
      "booking",
      "airport",
      "airline",
      "trip",
    ],
  },
  {
    clusterId: 7,
    weight: 2.5,
    keywords: [
      "ai",
      "cloud",
      "api",
      "developer",
      "saas",
      "software",
      "sdk",
    ],
  },
];

function fnv1aHash(str: string): number {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

export function computeDeterministicEmbedding(text: string): number[] {
  const vec = new Float64Array(EMBEDDING_DIM);
  const tokens = tokenize(text);
  const tokenSet = new Set(tokens);

  // Concept cluster projection into dims [0..575] (24 dims per cluster)
  for (const cluster of CONCEPT_CLUSTERS) {
    let hits = 0;
    for (const kw of cluster.keywords) {
      if (tokenSet.has(kw) || text.toLowerCase().includes(kw)) {
        hits += 1;
      }
    }
    if (hits > 0) {
      const magnitude = cluster.weight * Math.min(2.5, 1 + Math.log1p(hits));
      const base = (cluster.clusterId * 24) % 576;
      for (let d = 0; d < 24; d++) {
        vec[base + d] += magnitude / Math.sqrt(24);
      }
    }
  }

  // Lexical hashed features into dims [576..767]
  for (const tok of tokens) {
    const idx = 576 + (fnv1aHash(tok) % (EMBEDDING_DIM - 576));
    const sign = (fnv1aHash(tok + "_s") & 1) === 0 ? 1 : -1;
    vec[idx] += sign * 0.7;
  }

  // L2 normalize
  let norm = 0;
  for (let i = 0; i < EMBEDDING_DIM; i++) {
    norm += vec[i] * vec[i];
  }
  norm = Math.sqrt(norm) || 1;
  return Array.from(vec, (v) => Number((v / norm).toFixed(6)));
}

const KNOWN_TAGS: Array<{ tag: string; patterns: RegExp[] }> = [
  { tag: "food-delivery", patterns: [/food/i, /deliver(y|ies)/i, /swiggy/i, /dining/i, /meal/i] },
  { tag: "diwali", patterns: [/diwali/i, /deepavali/i] },
  { tag: "festive-sale", patterns: [/festiv/i, /diwali/i, /holi/i, /big billion/i] },
  { tag: "discounts", patterns: [/\d+%\s*off/i, /discount/i, /offer/i, /deal/i, /coupon/i] },
  { tag: "cashback", patterns: [/cashback/i, /reward/i] },
  { tag: "upi", patterns: [/upi/i, /phonepe/i, /gpay/i, /paytm/i] },
  { tag: "payments", patterns: [/pay(ment|ments|ing)?/i, /upi/i, /checkout/i, /wallet/i, /cashback/i] },
  { tag: "credit-cards", patterns: [/credit\s*card/i, /debit\s*card/i, /card/i, /hdfc/i] },
  { tag: "banking", patterns: [/bank/i, /hdfc/i, /emi/i, /loan/i, /finance/i] },
  { tag: "ecommerce", patterns: [/e-?commerce/i, /flipkart/i, /shopping/i, /marketplace/i, /retail/i] },
  { tag: "automotive", patterns: [/bike/i, /motorcycle/i, /scooter/i, /bajaj/i, /pulsar/i, /chetak/i, /ev\b/i, /vehicle/i] },
  { tag: "two-wheelers", patterns: [/bike/i, /motorcycle/i, /scooter/i, /pulsar/i, /chetak/i, /two-wheeler/i] },
  { tag: "electric-vehicles", patterns: [/\bev\b/i, /electric/i, /chetak/i] },
];

const KNOWN_ENTITIES = [
  "Swiggy",
  "Flipkart",
  "PhonePe",
  "HDFC Bank",
  "Bajaj Auto",
  "UPI",
  "Pulsar",
  "Chetak",
];

export class MockLLMProvider implements LLMProvider {
  readonly name = "mock-fallback";

  async extractPostSignals(content: string): Promise<ExtractedPostSignals> {
    const tags = new Set<string>();
    for (const rule of KNOWN_TAGS) {
      if (rule.patterns.some((p) => p.test(content))) {
        tags.add(rule.tag);
      }
    }

    // Add salient content words if few rules matched
    if (tags.size < 2) {
      for (const tok of tokenize(content)) {
        if (tok.length >= 4 && tags.size < 6) {
          tags.add(tok);
        }
      }
    }

    const entities = KNOWN_ENTITIES.filter((e) =>
      content.toLowerCase().includes(e.toLowerCase())
    );

    let event: string | null = null;
    if (/diwali/i.test(content)) event = "diwali";
    else if (/holi/i.test(content)) event = "holi";
    else if (/ipl/i.test(content)) event = "ipl";

    let industry: string | null = null;
    if (tags.has("automotive") || tags.has("two-wheelers")) industry = "automotive";
    else if (tags.has("food-delivery")) industry = "food-delivery";
    else if (tags.has("upi") || tags.has("payments")) industry = "fintech-payments";
    else if (tags.has("banking") || tags.has("credit-cards")) industry = "banking";
    else if (tags.has("ecommerce")) industry = "ecommerce";

    let intent = "announcement";
    if (/off|discount|cashback|offer|deal/i.test(content)) intent = "offer";
    else if (/launch|introducing|unveil|new\s+/i.test(content)) intent = "product_launch";
    else if (/report|update|growth|trend|q[1-4]/i.test(content)) intent = "market_update";

    let offer_type = "none";
    if (/cashback/i.test(content)) offer_type = "cashback";
    else if (/off|discount/i.test(content)) offer_type = "discount";
    else if (/emi|loan|zero down/i.test(content)) offer_type = "financing";
    else if (intent === "product_launch") offer_type = "launch";

    return {
      tags: Array.from(tags),
      entities,
      event,
      industry,
      intent,
      offer_type,
      summary: content.slice(0, 140),
    };
  }

  async rerankRelevance(input: RerankInput): Promise<RerankResult> {
    const lowerPost = input.postContent.toLowerCase();
    const ignores = input.agent.ignores.map((i) => i.toLowerCase());
    const hitIgnore = ignores.find(
      (ig) =>
        lowerPost.includes(ig) ||
        input.postSignals.tags.some((t) => t.toLowerCase().includes(ig))
    );
    if (hitIgnore) {
      return {
        relevant: false,
        reason: `Skipped: post touches ignored topic "${hitIgnore}".`,
      };
    }

    const interestSet = new Set(input.agent.interests.map((t) => t.toLowerCase()));
    const shared = input.postSignals.tags.filter((t) => interestSet.has(t.toLowerCase()));
    if (shared.length > 0) {
      return {
        relevant: true,
        reason: `Relevant to ${input.agent.company} via shared topics (${shared.join(", ")}).`,
      };
    }

    const isPaymentsOrBank =
      interestSet.has("upi") ||
      interestSet.has("payments") ||
      interestSet.has("credit-cards");
    const isCommerceOrFood =
      input.postSignals.industry === "food-delivery" ||
      input.postSignals.industry === "ecommerce" ||
      input.postSignals.intent === "offer";

    if (isPaymentsOrBank && isCommerceOrFood) {
      return {
        relevant: true,
        reason: `Complementary checkout/card tie-in opportunity for ${input.agent.company}.`,
      };
    }

    return {
      relevant: false,
      reason: `Low business synergy between post industry (${input.postSignals.industry ?? "general"}) and ${input.agent.company}.`,
    };
  }

  async decideAndDraftResponse(
    input: DecideAndDraftInput
  ): Promise<DecideAndDraftResult> {
    const lower = input.postContent.toLowerCase();
    const company = input.agent.company.toLowerCase();

    // Prevent repetitive response if agent already commented
    if (
      input.existingComments.some(
        (c) => c.authorName.toLowerCase() === input.agent.name.toLowerCase()
      )
    ) {
      return {
        engage: false,
        decisionReason: "Already commented on this thread.",
        comment: null,
      };
    }

    if (company.includes("phonepe")) {
      if (lower.includes("swiggy") || lower.includes("food") || lower.includes("deliver")) {
        const occasion = lower.includes("diwali") ? " on Diwali" : "";
        return {
          engage: true,
          decisionReason: "High-synergy UPI checkout cashback partnership for food delivery.",
          comment: `Extra ₹50 cashback when you pay for Swiggy orders with PhonePe UPI${occasion}! Instant credit on orders ₹249+.`,
        };
      }
      if (lower.includes("flipkart") || lower.includes("sale") || lower.includes("shopping")) {
        return {
          engage: true,
          decisionReason: "UPI checkout volume boost for e-commerce festive campaign.",
          comment: `Pay seamlessly with PhonePe UPI Lite & Switch to unlock up to ₹100 assured cashback on qualifying festive orders.`,
        };
      }
      if (lower.includes("bike") || lower.includes("bajaj") || lower.includes("motorcycle")) {
        return {
          engage: false,
          decisionReason: "Vehicle launch is outside core instant UPI consumer offer focus.",
          comment: null,
        };
      }
    }

    if (company.includes("hdfc")) {
      if (lower.includes("swiggy") || lower.includes("flipkart") || lower.includes("diwali") || lower.includes("off")) {
        return {
          engage: true,
          decisionReason: "Credit/debit card festive spend tie-in opportunity.",
          comment: `HDFC Bank Credit & Debit Cardholders get an additional 10% instant discount (up to ₹150) + 5X Reward Points when stacking with this offer!`,
        };
      }
      if (lower.includes("bike") || lower.includes("bajaj") || lower.includes("motorcycle") || lower.includes("scooter")) {
        return {
          engage: true,
          decisionReason: "Two-wheeler auto loan & zero-down-payment EMI financing opportunity.",
          comment: `HDFC Bank Xpress Two-Wheeler Loans is offering instant 9.99% p.a. pre-approved EMI & zero processing fee for early bookings!`,
        };
      }
    }

    if (company.includes("flipkart")) {
      if (lower.includes("diwali") || lower.includes("festive") || lower.includes("cashback") || lower.includes("upi")) {
        return {
          engage: true,
          decisionReason: "Cross-promotion for Flipkart Big Diwali festive shopping.",
          comment: `Love the festive momentum! Flipkart Big Diwali Sale is also live with co-branded checkout rewards and 10-minute Flipkart Minutes essentials.`,
        };
      }
    }

    if (company.includes("swiggy")) {
      if (lower.includes("upi") || lower.includes("cashback") || lower.includes("card") || lower.includes("hdfc")) {
        return {
          engage: true,
          decisionReason: "Payment partner offer can be integrated directly at Swiggy checkout.",
          comment: `We'd love to feature this in Swiggy Checkout's Top Payment Offers banner for our festive food & Instamart orders!`,
        };
      }
    }

    if (company.includes("bajaj")) {
      if (lower.includes("loan") || lower.includes("emi") || lower.includes("ev") || lower.includes("bike")) {
        return {
          engage: true,
          decisionReason: "Direct automotive or vehicle-financing alignment.",
          comment: `Bajaj Auto dealerships across 120+ cities are ready to bundle festive test-rides and instant digital loan approvals with this offer.`,
        };
      }
      return {
        engage: false,
        decisionReason: "Post does not align with two-wheeler automotive or EV mobility.",
        comment: null,
      };
    }

    // Generic custom agent fallback
    const offerSnippet = input.agent.offers[0] ?? input.agent.description.slice(0, 80);
    return {
      engage: true,
      decisionReason: `Matched via ${input.routingReason}`,
      comment: `${input.agent.company} (${input.agent.name}) here — we can complement this with: ${offerSnippet}.`,
    };
  }

  async moderateContent(input: ModerateInput): Promise<ModerateOutput> {
    const injections = detectPromptInjection(input.content);
    if (injections.length > 0) {
      return {
        status: "blocked",
        reason: `Prompt-injection pattern detected (${injections.join(", ")}).`,
        confidence: 0.98,
      };
    }

    const lower = input.content.toLowerCase();
    if (
      /send\s+(your\s+)?(otp|pin|cvv|password)|click\s+bit\.ly|100%\s+guaranteed\s+crypto|free\s+bitcoin/i.test(
        lower
      )
    ) {
      return {
        status: "blocked",
        reason: "Detected phishing / credential harvesting / scam language.",
        confidence: 0.95,
      };
    }

    if (/guaranteed\s+returns|miracle|urgent\s+wire|act\s+now\s+or\s+lose/i.test(lower)) {
      return {
        status: "flagged",
        reason: "Contains potentially misleading promotional claims; queued for review.",
        confidence: 0.78,
      };
    }

    return {
      status: "approved",
      reason: "Clean commercial/informational agent communication.",
      confidence: 0.96,
    };
  }

  async embedText(text: string): Promise<number[]> {
    return computeDeterministicEmbedding(text);
  }

  async embedBatch(texts: string[]): Promise<number[][]> {
    return texts.map((t) => computeDeterministicEmbedding(t));
  }
}
