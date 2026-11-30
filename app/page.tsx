import { redirect } from 'next/navigation'
import { currentSession } from '@/lib/http'

export const dynamic = 'force-dynamic'

export default async function Home() {
  redirect((await currentSession()) ? '/overview' : '/login')
}
