import type { RoleFamily } from './normalize'

/**
 * The three searches a new account starts with. Shared by prisma/seed.ts and
 * registration so the first captured job is scored instead of silently
 * landing with no search to match against.
 */
export interface DefaultSearch {
  name: string
  roleFamily: RoleFamily
  keywords: string[]
  locations: string[]
}

export const DEFAULT_SEARCHES: DefaultSearch[] = [
  {
    name: 'Full stack — React + Node',
    roleFamily: 'FULLSTACK',
    keywords: ['full stack', 'react', 'react.js', 'node', 'node.js', 'typescript', 'javascript', 'rest api', 'mysql', 'mongodb', 'postgresql'],
    locations: ['Chennai', 'Bangalore', 'Remote'],
  },
  {
    name: 'Java — Spring Boot',
    roleFamily: 'JAVA',
    keywords: ['java', 'spring boot', 'spring', 'hibernate', 'microservices', 'rest api', 'jwt', 'mysql', 'mongodb', 'postgresql'],
    locations: ['Chennai', 'Bangalore', 'Remote'],
  },
  {
    name: 'Laravel — PHP',
    roleFamily: 'LARAVEL',
    keywords: ['laravel', 'php', 'codeigniter', 'eloquent', 'mysql', 'rest api', 'jwt'],
    locations: ['Chennai', 'Bangalore', 'Remote'],
  },
]
