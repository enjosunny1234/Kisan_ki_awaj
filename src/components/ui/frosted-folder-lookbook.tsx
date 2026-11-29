import { useState } from "react"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, FolderOpen } from "lucide-react"

export type FolderSheet = {
  title: string
  code: string
  detail: string
  emoji: string
  image: string
}

type FrostedFolderLookbookProps = {
  title?: string
  subtitle?: string
  line?: string
  footer?: string
  wordmark?: string
  tint?: string
  paper?: string
  background?: string
  height?: string
  openLabel?: string
  closeLabel?: string
  sheets?: FolderSheet[]
  sheetKey?: string
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

const defaultSheets: FolderSheet[] = [
  { title: "Wheat", code: "Today ₹2,450", detail: "Budaun mandi · ▲ ₹30 since yesterday", emoji: "🌾", image: "https://images.unsplash.com/photo-1500382017468-9049fed747ef?auto=format&fit=crop&w=480&q=85" },
  { title: "Mustard", code: "Today ₹5,650", detail: "Budaun mandi · ▲ ₹45 since yesterday", emoji: "🌼", image: "https://images.unsplash.com/photo-1499529112087-3cb3b73cec95?auto=format&fit=crop&w=480&q=85" },
  { title: "Potato", code: "Today ₹1,320", detail: "Budaun mandi · ▼ ₹35 since yesterday", emoji: "🥔", image: "https://images.unsplash.com/photo-1518977676601-b53f82aba655?auto=format&fit=crop&w=480&q=85" },
  { title: "Onion", code: "Today ₹2,460", detail: "Budaun mandi · ▲ ₹60 since yesterday", emoji: "🧅", image: "https://images.unsplash.com/photo-1518843875459-f738682238a6?auto=format&fit=crop&w=480&q=85" },
]

export function FrostedFolderLookbook({
  title = "Mandi File",
  subtitle = "Today's crop prices",
  line = "Budaun · Uttar Pradesh",
  footer = "Today's prices",
  wordmark = "Awaaz",
  tint = "#9ccc65",
  paper = "#fbf6e6",
  background = "transparent",
  height = "70svh",
  openLabel = "Open file",
  closeLabel = "Close file",
  sheets = defaultSheets,
  sheetKey = "",
  open: controlledOpen,
  onOpenChange,
}: FrostedFolderLookbookProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
  const [failedImages, setFailedImages] = useState<string[]>([])
  const prefersReducedMotion = useReducedMotion()
  const isOpen = controlledOpen ?? uncontrolledOpen
  const transition = prefersReducedMotion ? { duration: 0 } : { type: "spring" as const, stiffness: 150, damping: 20 }

  function setOpen(value: boolean) {
    if (controlledOpen === undefined) setUncontrolledOpen(value)
    onOpenChange?.(value)
  }

  return (
    <section
      className="folder-lookbook"
      style={{ height, background, ["--folder-tint" as string]: tint, ["--folder-paper" as string]: paper }}
      aria-label={title}
    >
      <AnimatePresence mode="wait">
        {isOpen ? (
          <motion.div
            key="open"
            className="folder-open"
            initial={{ opacity: 0, y: prefersReducedMotion ? 0 : 20, scale: prefersReducedMotion ? 1 : 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: prefersReducedMotion ? 0 : 12 }}
            transition={transition}
          >
            <header className="folder-open-heading">
              <span className="folder-kicker"><FolderOpen size={15} /> {footer}</span>
              <button className="folder-close" type="button" onClick={() => setOpen(false)} aria-label={closeLabel}>
                <ChevronDown size={17} /> {closeLabel}
              </button>
            </header>
            <div className="folder-sheets">
              {sheets.slice(0, 4).map((sheet, index) => {
                const failed = failedImages.includes(sheet.title)
                return (
                  <motion.article
                    className="folder-sheet"
                    key={`${sheetKey}-${sheet.title}-${sheet.code}-${index}`}
                    initial={{ opacity: 0, y: prefersReducedMotion ? 0 : 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ ...transition, delay: prefersReducedMotion ? 0 : index * 0.05 }}
                  >
                    <div className={`sheet-photo${failed ? " image-failed" : ""}`}>
                      <span className="sheet-fallback-emoji" aria-hidden="true">{sheet.emoji}</span>
                      {!failed && (
                        <img
                          src={sheet.image}
                          alt={`${sheet.title} crop`}
                          loading="lazy"
                          onError={() => setFailedImages((current) => [...current, sheet.title])}
                        />
                      )}
                      <span className="sheet-index">0{index + 1}</span>
                    </div>
                    <div className="sheet-copy">
                      <strong>{sheet.title}</strong>
                      <span className="sheet-price">{sheet.code}</span>
                      <span className="sheet-detail">
                        {sheet.detail.includes("▼") ? <ArrowDown size={12} /> : sheet.detail.includes("▲") ? <ArrowUp size={12} /> : null}
                        {sheet.detail.replace(/[▲▼]/g, "")}
                      </span>
                    </div>
                  </motion.article>
                )
              })}
            </div>
          </motion.div>
        ) : (
          <motion.button
            key="closed"
            type="button"
            className="folder-cover"
            aria-label={openLabel}
            onClick={() => setOpen(true)}
            initial={{ opacity: 0, y: prefersReducedMotion ? 0 : 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: prefersReducedMotion ? 0 : 10, scale: 0.98 }}
            transition={transition}
          >
            <span className="folder-tab" />
            <span className="folder-cover-top">
              <span className="folder-stamp">KA <span>•</span> 24</span>
              <span className="folder-mark">{wordmark}</span>
            </span>
            <span className="folder-cover-title">{title}</span>
            <span className="folder-cover-subtitle">{subtitle}</span>
            <span className="folder-rule" />
            <span className="folder-cover-bottom">
              <span>{line}</span>
              <span className="folder-open-hint"><ChevronUp size={15} /> {openLabel}</span>
            </span>
          </motion.button>
        )}
      </AnimatePresence>
    </section>
  )
}
