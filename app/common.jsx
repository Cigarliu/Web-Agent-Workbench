import React, { useEffect, useId, useRef } from 'react'
import { X } from 'lucide-react'
export function Button({ label, children, ...props }) {
  return (
    <button type="button" aria-label={label} title={label} {...props}>
      {children}
    </button>
  )
}
export function Dialog({ title, close, children, wide = false }) {
  const ref = useRef(),
    id = useId()
  useEffect(() => {
    const el = ref.current
    const previous = document.activeElement
    el.showModal()
    return () => {
      el.close()
      if (previous?.isConnected && document.activeElement === document.body)
        previous.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="dialogBody">
        <header>
          <h2 id={id}>{title}</h2>
          <Button label="关闭" onClick={close}>
            <X />
          </Button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
export function Orb({ size = 32, active = false }) {
  const id = 'orb' + useId().replace(/\W/g, '')
  return (
    <svg
      className={'orb ' + (active ? 'live' : '')}
      style={{ width: size, height: size }}
      viewBox="0 0 60 60"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={id} cx=".35" cy=".18" r=".9">
          <stop stopColor="#baf8fa" />
          <stop offset=".33" stopColor="#7ebffa" />
          <stop offset=".67" stopColor="#5265e0" />
          <stop offset="1" stopColor="#302186" />
        </radialGradient>
        <linearGradient id={id + 'f'} x1=".6" y1=".05" x2=".5" y2=".97">
          <stop stopColor="#fffffc" />
          <stop offset=".37" stopColor="#73e6ee" />
          <stop offset=".58" stopColor="#677dfd" />
          <stop offset="1" stopColor="#382bac" stopOpacity=".25" />
        </linearGradient>
        <linearGradient id={id + 'v'} x1=".1" y1=".35" x2="1" y2=".6">
          <stop stopColor="#9bfaf5" />
          <stop offset=".63" stopColor="#8276fc" />
          <stop offset="1" stopColor="#e3aafa" />
        </linearGradient>
        <clipPath id={id + 'clip'}>
          <circle cx="30" cy="30" r="28" />
        </clipPath>
      </defs>
      <g clipPath={'url(#' + id + 'clip)'}>
        <circle cx="30" cy="30" r="28" fill={'url(#' + id + ')'} />
        <g className="wave">
          <path d="M-1 37Q19 13 32 34T64 20V59H0" fill={'url(#' + id + 'v)'} />
          <path d="M-2 25C21 55 32 15 46 16Q56 14 65 35V72H-2Z" fill={'url(#' + id + 'f)'} />
          <path d="M-3 28 C23 64 38 9 60 27Q44 12 27 29T-3 28" fill="white" opacity=".7" />
          <path d="M0 24C24 11 39 56 61 26 Q45 55 27 35T0 24" fill="white" opacity=".4" />
        </g>
      </g>
      <circle cx="30" cy="30" r="27.7" stroke="#ffffff66" strokeWidth="1.5" fill="none" />
    </svg>
  )
}
export const formatTime = (ms) =>
  ms < 1000
    ? Math.round(ms) + ' ms'
    : ms < 60000
      ? (ms / 1000).toFixed(1) + ' 秒'
      : Math.floor(ms / 60000) + ' 分 ' + Math.round((ms / 1000) % 60) + ' 秒'
export const leaf = (path) => path.slice(path.lastIndexOf('/') + 1)
export const count = (n) => n?.toLocaleString('en-US') || '0'
export function copy(text, wb) {
  if (!navigator.clipboard) {
    wb.toast('无法访问剪贴板，请选择文本复制。')
    return
  }
  navigator.clipboard.writeText(text).then(
    () => wb.toast('已复制'),
    () => wb.toast('无法访问剪贴板，请选择文本复制。'),
  )
}
