# Facilitator checklist

Participants sign in with their own Google accounts through one sign-in client that you
own. While the app is in **Testing**, only Google accounts you list as test users can
sign in (at most 100).

## A week before

1. In the [Google Cloud console](https://console.cloud.google.com), create a project for
   the workshop and enable the **Tag Manager API** (APIs & Services → Library).
2. **Google Auth Platform** (formerly "OAuth consent screen"):
   - **Branding**: app name (for example "GTM Preview Workshop") and a support email.
   - **Audience**: **External**, publishing status **Testing**.
   - **Data access**: `https://www.googleapis.com/auth/tagmanager.readonly` and
     `https://www.googleapis.com/auth/tagmanager.edit.containerversions`.
3. **Clients → Create client → Desktop app.** Keep the Client ID and Client secret for
   participants. Do not commit them to this repository.
4. Collect each participant's Google sign-in email and add them under **Audience → Test
   users**.
5. **Rehearse end to end** with a real container on a real site: `npm run preview`
   through to a report, on each operating system you expect in the room.

## On the day

- Share the two values privately (a slide shown in the room, or a direct message), for
  participants to put in their `.env`.
- Anyone not on the test-user list sees "Access blocked". Add them under Audience → Test
  users; it takes effect within a few minutes.
- The consent screen warns "Google hasn't verified this app". That is expected for an app
  in Testing; participants click **Continue**.

## Afterwards

Delete the client (Clients → the client → Delete), or the whole project. That ends every
participant's access at once. Participants can also remove the app themselves at
[myaccount.google.com/permissions](https://myaccount.google.com/permissions).

## Why a Desktop client, and what the secret allows

The tool runs on each participant's own computer and receives Google's reply on
`127.0.0.1`, which is what Desktop clients are for. Google does not treat a Desktop
client's secret as confidential. Still, keep it out of public places: with it, anyone can
show a consent screen for your app, although only your test users can complete it.
