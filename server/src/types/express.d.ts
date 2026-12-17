import type { SafeUser } from "../modules/auth/auth.types.js";

declare global {
  namespace Express {
    interface Request {
      authUser?: SafeUser;
    }
  }
}

export {};
