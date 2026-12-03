import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { getOcrSelectionRegion, isValidOcrRegion, type OcrRegion } from '../lib/ocr'

interface Props {
  src: string
  alt: string
  onSelect: (region: OcrRegion) => void
  imageTransform: string
}

export default function OcrRegionSelector({ src, alt, onSelect, imageTransform }: Props) {
  const surface = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const drag = useRef<{ id: number; start: { x: number; y: number } } | null>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [draft, setDraft] = useState<OcrRegion | null>(null)

  useEffect(() => { surface.current?.focus() }, [])

  function point(event: PointerEvent, img: HTMLImageElement) {
    const rect = img.getBoundingClientRect()
    return {
      x: Math.round((event.clientX - rect.left) * img.naturalWidth / rect.width),
      y: Math.round((event.clientY - rect.top) * img.naturalHeight / rect.height),
    }
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    const img = image.current
    if (!img || !size.width || event.button !== 0 || drag.current) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { id: event.pointerId, start: point(event, img) }
  }

  function update(event: PointerEvent, finish = false) {
    const active = drag.current
    const img = image.current
    if (!active || active.id !== event.pointerId || !img) return
    const region = getOcrSelectionRegion(active.start, point(event, img), size)
    if (!finish) {
      setDraft(region)
      return
    }
    drag.current = null
    setDraft(null)
    if (isValidOcrRegion(region)) onSelect(region)
  }

  function cancel(event: PointerEvent) {
    if (drag.current?.id !== event.pointerId) return
    drag.current = null
    setDraft(null)
  }

  return (
    <div
      ref={surface}
      tabIndex={0}
      aria-label="OCR selection"
      className="relative inline-flex shrink-0 cursor-crosshair select-none touch-none outline-none"
      style={{ transform: imageTransform }}
      onPointerDown={start}
      onPointerMove={update}
      onPointerUp={(event) => update(event, true)}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onWheel={(event) => { if (drag.current) event.stopPropagation() }}
    >
      <img ref={image} src={src} alt={alt} draggable={false}
        onLoad={(event) => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
        className="block max-w-[90vw] max-h-[calc(100vh-4rem)] object-contain" />
      <div
        data-testid={draft ? 'ocr-drag-box' : undefined}
        className={draft ? 'pointer-events-none absolute border border-white' : 'pointer-events-none absolute inset-0 bg-black/50'}
        style={draft ? {
          left: draft.x / size.width * 100 + '%',
          top: draft.y / size.height * 100 + '%',
          width: draft.width / size.width * 100 + '%',
          height: draft.height / size.height * 100 + '%',
          boxShadow: '0 0 0 200vmax rgb(0 0 0 / 50%)',
        } : undefined}
      />
    </div>
  )
}
