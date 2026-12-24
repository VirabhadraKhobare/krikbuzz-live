import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const db = new PrismaClient();

async function main() {
  const email = (
    process.env.ADMIN_EMAIL || "admin@krikbuzz.local"
  ).toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!password) throw new Error("ADMIN_PASSWORD missing in .env");
  const existing = await db.user.findUnique({ where: { email } });
  const passwordHash = await bcrypt.hash(password, 12);
  if (existing) {
    await db.user.update({
      where: { email },
      data: { role: "admin", passwordHash },
    });
    console.log(`Admin updated: ${email}`);
  } else {
    await db.user.create({
      data: { email, name: "Krikbuzz Admin", passwordHash, role: "admin" },
    });
    console.log(`Admin created: ${email}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
