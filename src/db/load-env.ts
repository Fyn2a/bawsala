import { config } from "dotenv";

// For CLI entry points only; Next.js loads env files itself.
// Earlier files win, and variables already set in the shell win over both.
config({ path: [".env.local", ".env"], quiet: true });
