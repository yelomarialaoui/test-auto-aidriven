# Login scenario

Goal: verify that a user can sign in to the website with the configured test account.

## Steps

1. If a cookie consent banner is shown, accept it ("I Agree") before anything else.
2. Open the website home page.
3. Click the "My account" icon in the header: the grey person silhouette. Do not click the "Log in / Register" button.
4. In the login form that appears, enter the username `{{username}}` into the email or username field.
5. Enter the password `{{password}}` into the password field.
6. Submit the form with the sign in button.
7. Verify that authentication succeeded: a success message or the signed-in state (for example "Signed in as ...") is visible.

## Expected result

The user is signed in and the success message is visible. If the login form rejects the credentials or the success state never appears, report the scenario as failed.
