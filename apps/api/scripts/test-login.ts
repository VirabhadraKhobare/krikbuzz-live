import "dotenv/config";

const base = `http://localhost:${process.env.PORT || 4000}`;
const email = (process.env.ADMIN_EMAIL || "").toLowerCase();
const password = process.env.ADMIN_PASSWORD || "";

async function main() {
  const res = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data: any = await res.json();
  console.log("status:", res.status);
  console.log("role:", data.user?.role, "| token received:", !!data.token, "| error:", data.error || "none");
}
main();
