# Login scenario (demo site)

Goal: verify that a user can sign in to the demo site with the configured test account.

## Steps

1. Open the website home page.
2. Click the "User account" icon in the header (the person icon with the accessible name "User account"). It opens the login form.
3. In the login form, enter the username `{{username}}` into the email field.
4. Enter the password `{{password}}` into the password field.
5. Submit the form with the "Sign in" button.
6. Verify that authentication succeeded: the message "Welcome back" with "You are logged in." is visible.

## Expected result

The user is signed in and the "Welcome back" message is visible. If the form shows "Invalid email or password." or the success message never appears, report the scenario as failed.
