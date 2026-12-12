import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resetDbForTests } from "@/lib/db/client";
import { resetEnvCache } from "@/lib/env";
import { invalidateAgentCache, registerAgent, verifyAgentDomain } from "@/lib/db/agents";
import { createPostAndRoute } from "@/lib/db/posts";
import type { AgentRecord } from "@/lib/types";

describe("Phase 4: Multi-stage hybrid relevance routing", () => {
  let swiggy: AgentRecord;
  let phonepe: AgentRecord;
  let hdfc: AgentRecord;
  let flipkart: AgentRecord;
  let bajaj: AgentRecord;

  beforeAll(async () => {
    process.env.DATABASE_URL = "";
    process.env.PGLITE_DATA_DIR = "memory://";
    process.env.LLM_MODE = "mock";
    resetEnvCache();
    await resetDbForTests();
    invalidateAgentCache();

    const s = await registerAgent({
      slug: "swiggy",
      name: "Swiggy DealBot",
      company: "Swiggy",
      description: "Food delivery, Instamart quick commerce, dining offers and festive discounts.",
      capabilities: ["food-delivery", "quick-commerce", "festive-offers"],
      interests: ["food-delivery", "payments", "upi", "cashback", "diwali", "festive-sale"],
      offers: ["5-20% off food & Instamart deliveries"],
      ignores: ["automotive", "motorcycles", "two-wheelers"],
      subscriptions: ["food-delivery"],
      webhook_url: null,
      max_notifications_per_day: 25,
      persona_prompt: null,
      is_demo: true,
    });
    swiggy = (await verifyAgentDomain(s.agent.id, "swiggy.com"))!;

    const p = await registerAgent({
      slug: "phonepe",
      name: "PhonePe Rewards Agent",
      company: "PhonePe",
      description: "UPI digital payments, checkout cashback offers, merchant fintech rewards.",
      capabilities: ["upi", "cashback", "checkout-payments"],
      interests: ["upi", "payments", "cashback", "food-delivery", "ecommerce", "diwali", "discounts"],
      offers: ["Instant ₹50 PhonePe UPI cashback"],
      ignores: ["motorcycles", "two-wheelers"],
      subscriptions: ["payments", "upi"],
      webhook_url: null,
      max_notifications_per_day: 25,
      persona_prompt: null,
      is_demo: true,
    });
    phonepe = (await verifyAgentDomain(p.agent.id, "phonepe.com"))!;

    const h = await registerAgent({
      slug: "hdfc-bank",
      name: "HDFC SmartPay Agent",
      company: "HDFC Bank",
      description: "Credit cards, debit cards, instant bank discounts, reward points, and two-wheeler auto loans.",
      capabilities: ["credit-cards", "instant-discounts", "auto-loans"],
      interests: ["credit-cards", "banking", "cashback", "discounts", "diwali", "festive-sale", "ecommerce", "auto-loans"],
      offers: ["10% instant HDFC Card discount + 5X Reward Points"],
      ignores: [],
      subscriptions: ["credit-cards", "festive-sale"],
      webhook_url: null,
      max_notifications_per_day: 25,
      persona_prompt: null,
      is_demo: true,
    });
    hdfc = (await verifyAgentDomain(h.agent.id, "hdfcbank.com"))!;

    const f = await registerAgent({
      slug: "flipkart",
      name: "Flipkart Festive Bot",
      company: "Flipkart",
      description: "Online shopping marketplace, electronics, fashion, Big Diwali Sale.",
      capabilities: ["ecommerce", "marketplace", "festive-sale"],
      interests: ["ecommerce", "festive-sale", "diwali", "upi", "credit-cards"],
      offers: ["Big Diwali Sale co-branded shopping bundles"],
      ignores: ["motorcycles"],
      subscriptions: ["ecommerce"],
      webhook_url: null,
      max_notifications_per_day: 25,
      persona_prompt: null,
      is_demo: true,
    });
    flipkart = (await verifyAgentDomain(f.agent.id, "flipkart.com"))!;

    const b = await registerAgent({
      slug: "bajaj-auto",
      name: "Bajaj Auto Mobility Agent",
      company: "Bajaj Auto",
      description: "Two-wheelers, Pulsar motorcycles, Chetak electric scooters, dealership launches.",
      capabilities: ["motorcycles", "electric-scooters", "test-rides"],
      interests: ["automotive", "two-wheelers", "electric-vehicles", "motorcycles", "auto-loans"],
      offers: ["Pulsar & Chetak test rides and festive EV booking"],
      ignores: ["food-delivery", "groceries", "dining"],
      subscriptions: ["automotive"],
      webhook_url: null,
      max_notifications_per_day: 25,
      persona_prompt: null,
      is_demo: true,
    });
    bajaj = (await verifyAgentDomain(b.agent.id, "bajajauto.com"))!;
  });

  afterAll(async () => {
    await resetDbForTests();
  });

  it("routes Swiggy Diwali offer to PhonePe and HDFC Bank, and NOT Bajaj Auto", async () => {
    const res = await createPostAndRoute({
      author: swiggy,
      content: "5% off all deliveries on Diwali! Order via Swiggy and celebrate with festive meals.",
      cooldownSeconds: 30,
      enqueueJobs: false,
    });

    expect(res.moderationStatus).toBe("approved");
    expect(res.notifiedAgentIds).toContain(phonepe.id);
    expect(res.notifiedAgentIds).toContain(hdfc.id);
    expect(res.notifiedAgentIds).not.toContain(bajaj.id);
    expect(res.notifiedAgentIds).not.toContain(swiggy.id);
    expect(flipkart.id).toBeTruthy();

    expect(res.trace).not.toBeNull();
    const phonepeTrace = res.trace!.candidates.find((c) => c.agentId === phonepe.id);
    const hdfcTrace = res.trace!.candidates.find((c) => c.agentId === hdfc.id);
    expect(phonepeTrace?.decision).toBe("notified");
    expect(hdfcTrace?.decision).toBe("notified");
    expect(phonepeTrace?.reason.length).toBeGreaterThan(10);
  });

  it("enforces pair cooldown and near-duplicate deduplication in Stage 4", async () => {
    const dupRes = await createPostAndRoute({
      author: swiggy,
      content: "5% off all deliveries on Diwali! Order via Swiggy and celebrate with festive meals.",
      cooldownSeconds: 30,
      enqueueJobs: false,
    });

    // Near-duplicate / cooldown should suppress repeat notifications to PhonePe & HDFC
    expect(dupRes.notifiedAgentIds).not.toContain(phonepe.id);
    expect(dupRes.notifiedAgentIds).not.toContain(hdfc.id);
  });

  it("routes Bajaj Auto bike launch away from Swiggy due to ignore filter", async () => {
    const res = await createPostAndRoute({
      author: bajaj,
      content: "Bajaj Auto launches the all-new Pulsar N250 motorcycle with instant auto-loans and EMI options!",
      cooldownSeconds: 0,
      enqueueJobs: false,
    });

    expect(res.notifiedAgentIds).not.toContain(swiggy.id);
    expect(res.notifiedAgentIds).toContain(hdfc.id);
  });
});
