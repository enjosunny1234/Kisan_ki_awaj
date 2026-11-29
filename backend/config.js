import dotenv from "dotenv"
import path from "node:path"
import { fileURLToPath } from "node:url"

const backendDirectory = path.dirname(fileURLToPath(import.meta.url))
const projectDirectory = path.resolve(backendDirectory, "..")

dotenv.config({ path: path.join(projectDirectory, ".env") })

export const config = {
  port: Number(process.env.PORT ?? 3000),
  apiKey: process.env.API_KEY ?? "",
  resourceId: process.env.RESOURCE_ID ?? "",
  adminSyncSecret: process.env.ADMIN_SYNC_SECRET ?? "",
  databasePath: path.resolve(process.env.DATABASE_PATH ?? (
    process.env.VERCEL ? path.join("/tmp", "kisan-fasal.sqlite") : path.join(backendDirectory, "data", "mandi.sqlite")
  )),
  projectDirectory,
}
