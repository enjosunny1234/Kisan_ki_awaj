import { useEffect, useRef, useState } from "react"

type Point = { x: number; y: number }
type CropStalk = {
  x: number
  y: number
  height: number
  scale: number
  depth: number
  phase: number
}
type Ripple = { x: number; y: number; born: number }

const fieldImage = "https://images.unsplash.com/photo-1500382017468-9049fed747ef?auto=format&fit=crop&w=2400&q=85"

function createCropStalks(width: number, height: number): CropStalk[] {
  const stalks: CropStalk[] = []
  const layers = 12
  const spacingScale = Math.max(1, width / 2200)

  for (let layer = 0; layer < layers; layer += 1) {
    const depth = (layer + 1) / layers
    const spacing = (44 - depth * 20) * spacingScale
    const y = height * (0.42 + depth * 0.64)
    const scale = 0.28 + depth * 0.86

    for (let x = -spacing; x < width + spacing; x += spacing) {
      stalks.push({
        x: x + (Math.random() - 0.5) * spacing * 0.5,
        y: y + (Math.random() - 0.5) * spacing * 0.3,
        height: (20 + depth * 112) * (0.78 + Math.random() * 0.42),
        scale,
        depth,
        phase: Math.random() * Math.PI * 2,
      })
    }
  }

  return stalks
}

function drawCropStalk(
  context: CanvasRenderingContext2D,
  stalk: CropStalk,
  time: number,
  pointer: Point,
  ripples: Ripple[],
) {
  const dx = stalk.x - pointer.x
  const dy = stalk.y - pointer.y
  const distance = Math.sqrt(dx * dx + dy * dy)
  const influence = Math.max(0, 1 - distance / 245)
  let rippleBend = 0

  for (const ripple of ripples) {
    const age = time - ripple.born
    const radius = age * 0.34
    const rippleDistance = Math.hypot(stalk.x - ripple.x, stalk.y - ripple.y)
    const ring = Math.exp(-(((rippleDistance - radius) / 34) ** 2))
    const fade = Math.max(0, 1 - age / 1500)
    rippleBend += ((stalk.x - ripple.x) / Math.max(1, rippleDistance)) * ring * fade
  }

  const wind = Math.sin(time * 0.00055 + stalk.phase) * 0.045
    + Math.sin(time * 0.00021 + stalk.phase * 1.7) * 0.025
  const cursorBend = (dx / Math.max(1, distance)) * influence * 0.42
  const bend = (wind + cursorBend + rippleBend * 0.15) * stalk.height
  const alpha = 0.2 + stalk.depth * 0.3
  const stemWidth = Math.max(0.65, stalk.scale * 1.25)

  context.save()
  context.translate(stalk.x, stalk.y)
  context.lineCap = "round"
  context.lineJoin = "round"

  context.beginPath()
  context.moveTo(0, 0)
  context.quadraticCurveTo(bend * 0.22, -stalk.height * 0.58, bend, -stalk.height)
  context.strokeStyle = `rgba(77, 117, 47, ${alpha})`
  context.lineWidth = stemWidth
  context.stroke()

  for (let leaf = 0; leaf < 3; leaf += 1) {
    const position = 0.28 + leaf * 0.19
    const direction = leaf % 2 === 0 ? 1 : -1
    const startX = bend * position * position
    const startY = -stalk.height * position
    const length = stalk.height * (0.3 - leaf * 0.025)
    const tipX = startX + direction * length * (0.76 + influence * 0.16)
    const tipY = startY - length * 0.52

    context.beginPath()
    context.moveTo(startX, startY)
    context.quadraticCurveTo(
      startX + direction * length * 0.72,
      startY - length * 0.25,
      tipX,
      tipY,
    )
    context.quadraticCurveTo(
      startX + direction * length * 0.18,
      startY - length * 0.22,
      startX,
      startY,
    )
    context.fillStyle = `rgba(${leaf % 2 ? "105, 150, 58" : "131, 166, 69"}, ${alpha * 0.68})`
    context.fill()
  }

  if (stalk.depth > 0.2) {
    const headX = bend
    const headY = -stalk.height
    const headSize = stalk.scale
    context.strokeStyle = `rgba(195, 164, 83, ${alpha * 0.62})`
    context.lineWidth = Math.max(0.55, headSize * 0.7)
    context.beginPath()
    context.moveTo(headX, headY)
    context.quadraticCurveTo(
      headX + 2 * headSize,
      headY - 5 * headSize,
      headX + 3 * headSize,
      headY - 11 * headSize,
    )
    context.stroke()

    context.fillStyle = `rgba(214, 185, 103, ${alpha * 0.72})`
    for (let grain = 0; grain < 5; grain += 1) {
      const grainY = headY - grain * 2.3 * headSize
      const grainSpread = grain * 0.42 * headSize
      context.beginPath()
      context.ellipse(
        headX + grainSpread,
        grainY - 2 * headSize,
        0.8 * headSize,
        1.8 * headSize,
        -0.35,
        0,
        Math.PI * 2,
      )
      context.fill()
      context.beginPath()
      context.ellipse(
        headX - grainSpread,
        grainY - 2 * headSize,
        0.8 * headSize,
        1.8 * headSize,
        0.35,
        0,
        Math.PI * 2,
      )
      context.fill()
    }
  }

  context.restore()
}

export default function InteractiveFarmBackground() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const frameRef = useRef<number>(0)
  const sizeRef = useRef({ width: 0, height: 0 })
  const stalksRef = useRef<CropStalk[]>([])
  const pointerRef = useRef<Point>({ x: -2000, y: -2000 })
  const targetPointerRef = useRef<Point>({ x: -2000, y: -2000 })
  const ripplesRef = useRef<Ripple[]>([])
  const lastRippleRef = useRef({ x: -2000, y: -2000, time: 0 })
  const [imageFailed, setImageFailed] = useState(false)

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext("2d")
    if (!canvas || !context) return

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    let lastFrameTime = 0

    const draw = (time: number) => {
      const { width, height } = sizeRef.current
      context.clearRect(0, 0, width, height)
      ripplesRef.current = ripplesRef.current.filter((ripple) => time - ripple.born < 1500)
      for (const stalk of stalksRef.current) {
        drawCropStalk(context, stalk, time, pointerRef.current, ripplesRef.current)
      }
    }

    const resize = () => {
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5)
      const width = window.innerWidth
      const height = window.innerHeight
      canvas.width = Math.round(width * pixelRatio)
      canvas.height = Math.round(height * pixelRatio)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
      sizeRef.current = { width, height }
      stalksRef.current = createCropStalks(width, height)
      if (reducedMotion) draw(performance.now())
    }

    const animate = (time: number) => {
      if (time - lastFrameTime >= 1000 / 30) {
        lastFrameTime = time
        const pointer = pointerRef.current
        const target = targetPointerRef.current
        pointer.x += (target.x - pointer.x) * 0.12
        pointer.y += (target.y - pointer.y) * 0.12
        draw(time)
      }
      frameRef.current = window.requestAnimationFrame(animate)
    }

    const onPointerMove = (event: PointerEvent) => {
      const now = performance.now()
      const last = lastRippleRef.current
      const moved = Math.hypot(event.clientX - last.x, event.clientY - last.y)
      targetPointerRef.current = { x: event.clientX, y: event.clientY }
      if (now - last.time > 90 && moved > 14) {
        ripplesRef.current.push({ x: event.clientX, y: event.clientY, born: now })
        if (ripplesRef.current.length > 6) ripplesRef.current.shift()
        lastRippleRef.current = { x: event.clientX, y: event.clientY, time: now }
      }
    }

    const onPointerLeave = () => {
      targetPointerRef.current = { x: -2000, y: -2000 }
    }

    resize()
    window.addEventListener("resize", resize)
    window.addEventListener("pointermove", onPointerMove, { passive: true })
    window.addEventListener("pointerleave", onPointerLeave)
    if (!reducedMotion) frameRef.current = window.requestAnimationFrame(animate)

    return () => {
      window.removeEventListener("resize", resize)
      window.removeEventListener("pointermove", onPointerMove)
      window.removeEventListener("pointerleave", onPointerLeave)
      window.cancelAnimationFrame(frameRef.current)
    }
  }, [])

  return (
    <div className={`farm-background${imageFailed ? " image-failed" : ""}`} aria-hidden="true">
      {!imageFailed && (
        <img
          className="farm-background-image"
          src={fieldImage}
          alt=""
          onError={() => setImageFailed(true)}
        />
      )}
      <div className="farm-background-shade" />
      <canvas ref={canvasRef} className="farm-crop-canvas" />
    </div>
  )
}
