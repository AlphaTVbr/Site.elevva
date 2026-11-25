import { defineApp } from 'convex/server'
import auth from '@convex-dev/auth/convex.config'
import authPassword from '@convex-dev/auth/components/password/convex.config'
import authUsername from '@convex-dev/auth/components/username/convex.config'

const app = defineApp()
app.use(auth)                                      // sessões (nome obrigatório: "auth")
app.use(authPassword, { name: 'authPassword' })    // senhas (hash)
app.use(authUsername, { name: 'authUsername' })    // login = e-mail da pessoa da equipe
export default app
