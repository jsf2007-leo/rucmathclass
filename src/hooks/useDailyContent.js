import { useEffect, useState } from 'react'
import { currentDaily, fetchDaily } from '../lib/dailyBackend'
import { useBeijingDate } from './useBeijingDate'

export function useDailyContent() {
  const date = useBeijingDate()
  const [day, setDay] = useState(() => currentDaily(date))
  useEffect(() => {
    let active = true
    fetchDaily(date).then(value => { if (active) setDay(value) })
    return () => { active = false }
  }, [date])
  return day.date === date ? day : currentDaily(date)
}
