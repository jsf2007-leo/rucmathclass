import { useEffect, useState } from 'react'
import { beijingDate, dayMs } from '../lib/calendarDate'

// 睡眠时计时器可能暂停。重新打开页面时也核对日期。
export function useBeijingDate() {
  const [date, setDate] = useState(() => beijingDate())
  useEffect(() => {
    const refresh = () => setDate(beijingDate())
    const midnight = Date.parse(date + 'T00:00:00+08:00') + dayMs
    const timer = setTimeout(refresh, Math.max(0, midnight - Date.now()))
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('pageshow', refresh)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('pageshow', refresh)
    }
  }, [date])
  return date
}
