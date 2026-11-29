import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import vm from 'node:vm'

function load(file) {
    const module = { exports: {} }
    const js = ts.transpileModule(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText
    vm.runInNewContext(js, { module, exports: module.exports, URLSearchParams })
    return module.exports
}
const { getAuthCallbackError } = load('src/lib/authCallbackError.ts')
const { friendlyAuthError } = load('src/lib/authErrors.ts')

test('expired links in a fragment produce actionable recovery without exposing tokens', () => {
    const error = getAuthCallbackError('', '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired&access_token=secret')
    assert.equal(error.code, 'otp_expired')
    assert.match(friendlyAuthError(error), /newest link/)
    assert.doesNotMatch(JSON.stringify(error), /secret|access_token/)
})

test('query errors and older Supabase error wording are supported', () => {
    assert.equal(getAuthCallbackError('?error_code=otp_expired', '').code, 'otp_expired')
    assert.match(friendlyAuthError({ message: 'Email link is invalid or has expired' }), /request a new verification email/)
})

test('ordinary Apple sign-in and recovery callbacks remain successful', () => {
    assert.equal(getAuthCallbackError('?code=apple-code', ''), null)
    assert.equal(getAuthCallbackError('', '#access_token=token&refresh_token=refresh&type=recovery'), null)
})

test('provider messages do not become arbitrary customer-facing error text', () => {
    const error = getAuthCallbackError('?error=access_denied&error_description=Untrusted+provider+message', '')
    assert.equal(friendlyAuthError(error, 'Please try signing in again.'), 'Please try signing in again.')
})
