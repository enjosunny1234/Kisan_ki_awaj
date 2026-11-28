import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import Admin from "./Admin"
import "./index.css"
import App from "./App"
import { KineticGridDemo } from "./demo"

const Page = window.location.pathname === "/admin"
  ? Admin
  : window.location.pathname === "/demo"
    ? KineticGridDemo
    : App

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Page />
  </StrictMode>,
)
