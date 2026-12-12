import { getDb } from "./client";

async function main() {
  const db = await getDb();
  console.log(`Migrations applied successfully using driver=${db.driver}`);
  await db.close();
}

if (require.main === module) {
  main().catch((err) => {
    console.error("Migration failed:", err);
    process.exit(1);
  });
}
