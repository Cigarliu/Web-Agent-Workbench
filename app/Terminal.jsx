import React, { useEffect, useRef, useState } from 'react'
import { Terminal as Emulator } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
export default function Terminal({ wb }) {
  const el = useRef(),
    [seq, reset] = useState(0),
    [closed, done] = useState(false)
  useEffect(() => {
    const term = new Emulator({
      cursorBlink: true,
      scrollback: 3000,
      theme: { background: '#131d2b', foreground: '#ecf2fb', cursor: '#7ad9ed' },
      fontSize: 13,
      lineHeight: 1.23,
      fontFamily: 'Consolas, Menlo, monospace',
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(el.current)
    let p,
      disposed = false
    function resize() {
      if (disposed || !el.current?.offsetWidth) return
      fit.fit()
      p?.resize(term.cols, term.rows)?.catch?.(() => {})
    }
    const ob = new ResizeObserver(resize)
    ob.observe(el.current)
    const input = term.onData((s) => p?.write(s).catch(() => {}))
    term.writeln('\x1b[38;5;111mAlpine Linux · /workspace\x1b[0m')
    ;(async () => {
      const proc = await wb.openTerminal()
      if (disposed) {
        await proc.close()
        return
      }
      p = proc
      resize()
      term.focus()
      for await (const chunk of proc.output) {
        if (disposed) break
        term.write(chunk)
      }
    })()
      .catch((e) => {
        if (!disposed) term.writeln(e.message)
      })
      .finally(() => {
        if (!disposed) {
          done(true)
        }
      })
    return () => {
      disposed = true
      ob.disconnect()
      input.dispose()
      p?.close()?.catch?.(() => {})
      term.dispose()
    }
  }, [wb, seq])
  return (
    <div className="term">
      <div className="terminal" ref={el} />
      {closed && (
        <button
          className="secondary"
          onClick={() => {
            reset(seq + 1)
            done(false)
          }}
        >
          重新打开终端
        </button>
      )}
    </div>
  )
}
