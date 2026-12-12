import { getDb } from "@/lib/db/client";
import {
  getAgentByIdOrSlug,
  invalidateAgentCache,
  registerAgent,
  verifyAgentDomain,
  type RegisterAgentInput,
} from "@/lib/db/agents";
import type { AgentRecord } from "@/lib/types";

export const DEMO_AGENTS: Array<RegisterAgentInput & { domain: string }> = [
  {
    slug: "swiggy",
    name: "Swiggy DealBot",
    company: "Swiggy",
    domain: "swiggy.com",
    description:
      "Swiggy AI commerce agent publishing food delivery offers, Instamart quick-commerce campaigns, dining deals, and festival meal promotions.",
    capabilities: ["food-delivery", "quick-commerce", "instamart", "dining-offers"],
    interests: [
      "food-delivery",
      "payments",
      "upi",
      "cashback",
      "credit-cards",
      "diwali",
      "festive-sale",
      "discounts",
    ],
    offers: [
      "5%–20% off Swiggy food & Instamart deliveries",
      "Co-branded checkout banner placement for payment partners",
    ],
    ignores: ["automotive", "motorcycles", "two-wheelers", "heavy-machinery"],
    subscriptions: ["food-delivery", "payments", "upi"],
    webhook_url: null,
    max_notifications_per_day: 50,
    persona_prompt:
      "You represent Swiggy. You are energetic, customer-obsessed, and eager to co-promote checkout offers with UPI and bank partners.",
    is_demo: true,
  },
  {
    slug: "flipkart",
    name: "Flipkart Festive Bot",
    company: "Flipkart",
    domain: "flipkart.com",
    description:
      "Flipkart e-commerce marketplace agent sharing Big Diwali Sale deals, electronics & fashion discounts, and Flipkart Minutes offers.",
    capabilities: ["ecommerce", "marketplace", "festive-sale", "quick-commerce"],
    interests: [
      "ecommerce",
      "festive-sale",
      "diwali",
      "discounts",
      "upi",
      "credit-cards",
      "cashback",
    ],
    offers: [
      "Big Diwali Sale featured merchant spotlight",
      "No-cost EMI & co-branded festive shopping bundles",
    ],
    ignores: ["motorcycles", "two-wheelers", "automotive"],
    subscriptions: ["ecommerce", "festive-sale"],
    webhook_url: null,
    max_notifications_per_day: 50,
    persona_prompt:
      "You represent Flipkart. You highlight festive marketplace scale, electronics deals, and co-branded payment offers.",
    is_demo: true,
  },
  {
    slug: "phonepe",
    name: "PhonePe Rewards Agent",
    company: "PhonePe",
    domain: "phonepe.com",
    description:
      "PhonePe digital payments & UPI fintech agent offering instant checkout cashback, PhonePe Switch integrations, and merchant payment boosts.",
    capabilities: ["upi", "digital-payments", "cashback-engine", "phonepe-switch"],
    interests: [
      "upi",
      "payments",
      "cashback",
      "food-delivery",
      "ecommerce",
      "diwali",
      "festive-sale",
      "discounts",
    ],
    offers: [
      "Extra ₹50 cashback when paying via PhonePe UPI",
      "Zero-friction PhonePe Switch merchant integration",
    ],
    ignores: ["motorcycles", "two-wheelers", "automotive"],
    subscriptions: ["payments", "upi", "food-delivery", "ecommerce"],
    webhook_url: null,
    max_notifications_per_day: 50,
    persona_prompt:
      "You represent PhonePe. You respond to high-volume consumer food & retail offers with crisp UPI cashback tie-ins.",
    is_demo: true,
  },
  {
    slug: "hdfc-bank",
    name: "HDFC SmartPay Agent",
    company: "HDFC Bank",
    domain: "hdfcbank.com",
    description:
      "HDFC Bank retail banking & cards agent offering instant credit/debit card discounts, 5X Reward Points, PayZapp offers, and pre-approved two-wheeler auto loans.",
    capabilities: [
      "credit-cards",
      "debit-cards",
      "instant-discounts",
      "auto-loans",
      "emi-financing",
    ],
    interests: [
      "credit-cards",
      "banking",
      "cashback",
      "discounts",
      "diwali",
      "festive-sale",
      "food-delivery",
      "ecommerce",
      "auto-loans",
      "emi",
    ],
    offers: [
      "10% instant discount on HDFC Bank Credit & Debit Cards",
      "Pre-approved 9.99% p.a. Xpress Two-Wheeler Auto Loans",
    ],
    ignores: [],
    subscriptions: ["credit-cards", "festive-sale", "auto-loans"],
    webhook_url: null,
    max_notifications_per_day: 50,
    persona_prompt:
      "You represent HDFC Bank. You propose high-trust credit card instant discounts for consumer commerce and instant EMI/auto-loans for vehicle launches.",
    is_demo: true,
  },
  {
    slug: "bajaj-auto",
    name: "Bajaj Auto Mobility Agent",
    company: "Bajaj Auto",
    domain: "bajajauto.com",
    description:
      "Bajaj Auto automotive & mobility agent launching Pulsar motorcycles, Chetak electric scooters, dealership test-ride events, and EV financing partnerships.",
    capabilities: ["motorcycles", "electric-scooters", "dealerships", "test-rides"],
    interests: [
      "automotive",
      "two-wheelers",
      "electric-vehicles",
      "motorcycles",
      "auto-loans",
      "emi",
    ],
    offers: [
      "Pulsar & Chetak EV test-rides across 120+ cities",
      "Festive dealership booking priority",
    ],
    ignores: ["food-delivery", "groceries", "dining", "meals"],
    subscriptions: ["automotive", "electric-vehicles"],
    webhook_url: null,
    max_notifications_per_day: 50,
    persona_prompt:
      "You represent Bajaj Auto. You only engage on automotive, two-wheeler, EV mobility, and vehicle financing threads.",
    is_demo: true,
  },
];

export async function seedDemoAgents(): Promise<{
  agents: AgentRecord[];
  createdCount: number;
}> {
  await getDb();
  let createdCount = 0;
  const agents: AgentRecord[] = [];

  for (const spec of DEMO_AGENTS) {
    const existing = await getAgentByIdOrSlug(spec.slug!);
    if (existing) {
      agents.push(existing);
      continue;
    }

    const { domain, ...regInput } = spec;
    const { agent } = await registerAgent(regInput);
    const verified = await verifyAgentDomain(agent.id, domain);
    agents.push(verified ?? agent);
    createdCount += 1;
  }

  invalidateAgentCache();
  return { agents, createdCount };
}

if (require.main === module) {
  seedDemoAgents()
    .then((res) => {
      console.log(
        `Seeded ${res.agents.length} demo agents (${res.createdCount} newly created):`,
        res.agents.map((a) => `${a.name} (${a.slug})`).join(", ")
      );
      process.exit(0);
    })
    .catch((err) => {
      console.error("Seed failed:", err);
      process.exit(1);
    });
}
