




## Entry 1: Creating the First Primary Monitor route

**Date:** 2026-12-19
**Milestone:** Monitoring
**Goal:** Write a primary Montor route through which we 

**Prompt I gave Code0:**
Hey i want you to write the primary routes and serve for the monitor route  for checking weather the ping request goes to the url or not

**What Code0 produced:**
It create the monitor route and service files in which the Url Monitoring is done and working

**What I verified:**
I add the Localhost url to check weather it is working or not 

**What I changed myself:**
Code i have once produced from the chatgpt for the initial commit takes 1 minutes for generation and add some commit up there and again give the prompt to the Code-0 to create the primary monitor but it actually takes the 10 minutes to generate the same code with the same commits and its even created more 2 folder inside the src as Event and Schedular  but nothing is present in the folder

**Outcome:**
All cases pass, and but the result was very bad and time consuming

## Entry 2: Probe function

**Date:** 2026-12-19
**Milestone:** Monitoring
**Goal:** Write a new whole controller,route,serviee for creating the monitoring or any api url

**Prompt I gave Code0:**
Hey i want you to write a Monitor route and create its a serviec and controller file whcih monitor controlelr which accept the api url thats is again validated with weather url is included with the http or https if not then reject the call and return errro responce as the api url is wrong


**What Code0 produced:**
it is created the monitor service which monitor the api url 

**What I verified:**
I ran it against actual api url for checking its working

**What I changed myself:**
there is a so much error present in the code such as 
if the api url is not present so instead of specfying that api is not present it gives api url is wrong 
so i add the some more error handelling to solve that and add a errro responce text

**Outcome:**
All cases pass, and I can explain how each error type is mapped.



## Entry 3: UI design system

**Date:** 2026-12-20
**Milestone:** Frontend / Design
**Goal:** Create a consistent design system (tokens, status colours, reusable components) for the Lazarus Monitor frontend without changing backend code, API calls or routes.

**Prompt I gave Code0:**
> You are improving the UI of Lazarus Monitor, a MERN uptime monitor with auto-healing. First read the existing frontend (components, routes, styles, API calls) and tell me what UI library or CSS approach it uses. Do NOT change backend code, API calls, routes or state logic. UI only. Do not add heavy dependencies; reuse what is installed.
> Create or refine a small design system for the existing dark theme: design tokens for background, surface, border, text, muted text, spacing and radius; consistent status colours (UP=green, COLD_START=blue, DEGRADED / NEEDS_ATTENTION=amber, DOWN=red, HEALING=purple, FAILED=dark red, PAUSED=grey); a reusable StatusBadge with readable labels and a tooltip; reusable Card, StatCard, DataTable, EmptyState, LoadingSkeleton, ErrorBanner, ConfirmDialog and Toast components; accessibility (contrast of at least 4.5:1, visible focus states, status never shown by colour alone); responsive down to 375 px with tables scrolling inside their container. Show me the file list you changed and a short summary before moving on.

**What Code0 produced:**
It first returned a plan: design tokens in a dedicated `design-tokens.css`, the seven status colours as specified, a `StatusBadge` with a tooltip, Card, StatCard, DataTable and the other components, then migration of existing components and a verification step. It also named its own risks: CSS conflicts, components that might not migrate, and accessible tooltips. It then implemented the system. 
Main problem was it was not able to provide the perfect color for down and up
for ex-for the Down i have give it as Light red but is make it Dark red 

**What I reviewed and wanted improved:**
Before accepting the plan I checked it for problems. FAILED (`#f87171`) is close to DOWN, PAUSED grey may fail the 4.5:1 text contrast, and status should not rely on colour alone. 
I also make the approx value of color from the image and gave it to Code0

**What I verified:**
It worked as intended when I ran it ,but color changed

**What Code0 got wrong / what I changed myself:**
Nothing was wrong ,but there is a slight differnet in the color for the DOWN status ,so i personally change the color to Light Red 

**Outcome:**
The design system was applied and the UI works. 


## Entry 4: Login and Register pages

**Date:** 2026-12-20
**Milestone:** Frontend / Authentication UI
**Goal:** Redesign the Login and Register pages using the new design system, keeping the existing submit handlers and API calls unchanged.

**Prompt I gave Code0:**
> Redesign the Login and Register pages using the design system. Centered card on the dark background with the Lazarus logo and a one-line tagline. Fields have visible labels, inline validation messages (email format, password at least 8 characters, confirm password match on Register), a show/hide password toggle, a disabled loading state on submit, and a friendly error banner for failed login (generic message, do not say which field was wrong). Link between Login and Register. Keep existing submit handlers and API calls unchanged. Mobile friendly.

**What Code0 produced:**
Redesigned Login and Register pages using the design system component. it created and updated the login or authentication form in the dark color and also provide the generic message

**What I verified:**
Everything works perfectly and correctly for the Login ,it gives proper error when the wrong credentials has been added 

**What Code0 got wrong / what I changed myself:**
Nothing gets wrong

**Outcome:**
The pages work with the existing backend and have the requested design and validation. 

-

## Entry 5 :MongoDB Integration for StatusCode and Autohealing 

**Date:** 2026-12-20
**Milestone:** Database/MongoDb
**Goal:** Add new fields in the Mongo Schema
**Prompt I gave Code0:**
## Objective

Modify the existing Monitor MongoDB model and backend monitor service to support Auto-healing configuration.

We need to persist whether Auto-healing is enabled and which HTTP response status codes the user has selected.

## 1. Update the existing Monitor schema

Add these two fields to the existing Monitor Mongoose model:

### autoHealingEnabled

- Type: Boolean
- Default: false
- Required: true

### autoHealingStatusCodes

- Type: Array of Numbers
- Default: []
- Allowed values:
  - 401
  - 404
  - 406
  - 410
  - 429
  - 500
  - 503

Add schema validation to ensure that only these status codes can be stored.

Do not create a new MongoDB collection. Modify the existing Monitor model.

## 2. Update monitor creation service

Modify the existing monitor creation logic to accept:

{
  "url": "https://my-api.onrender.com",
  "autoHealingEnabled": true,
  "autoHealingStatusCodes": [500, 503]
}

For a monitor without Auto-healing:

{
  "url": "https://example.com",
  "autoHealingEnabled": false,
  "autoHealingStatusCodes": []
}

Requirements:

- Save both fields in MongoDB.
- If fields are omitted, use the default values.
- Validate that status codes are numbers.
- Reject unsupported status codes.
- Remove duplicate status codes.
- If Auto-healing is disabled, ensure the status code array is empty.
- Do not enable Auto-healing automatically.

## 3. Update monitor editing service

Allow users to update:

- autoHealingEnabled
- autoHealingStatusCodes

Apply the same validation rules used during monitor creation.

If Auto-healing is disabled, clear the selected status codes.

Do not allow users to modify fields they do not own.

## 4. Render ownership validation

If autoHealingEnabled is true:

- Require hostingProvider to be RENDER.
- Require a valid Render integration linked to the authenticated user.
- Require the Render service to have been verified against that user's connected Render API key.
- Verify the Render service ID and monitor URL association on the backend.
- Reject attempts to enable Auto-healing for unverified services.

Do not trust frontend ownership or verification flags.

If the existing implementation does not yet persist verified Render service information, identify that dependency and report it instead of inventing fields or bypassing verification.

## 5. Monitor response

Include these fields in the normal Monitor API response:

{
  "autoHealingEnabled": true,
  "autoHealingStatusCodes": [500, 503]
}

Never expose sensitive IntegrationKey information.

## 6. Backward compatibility

Existing monitors must continue working.

For existing documents that do not contain these fields:

- autoHealingEnabled should behave as false.
- autoHealingStatusCodes should behave as [].

Do not break existing monitor creation, updating, listing, or monitoring functionality.

## 7. Scope restrictions

Do NOT implement:

- Automatic redeployment.
- Consecutive failure counting.
- Incident creation.
- Healing scheduler.
- Recovery execution.
- New collections.

Only update the existing Monitor schema, backend validation, creation/update service, and API responses.

## 8. Testing

Test:

1. Create a monitor with Auto-healing disabled.
2. Create a monitor with Auto-healing enabled and [500, 503].
3. Reject unsupported status codes.
4. Reject string status codes.
5. Remove duplicate codes.
6. Reject Auto-healing for non-Render services.
7. Reject Auto-healing for unverified Render services.
8. Disable Auto-healing and clear its status code array.
9. Update existing monitors without breaking old records.
10. Verify normal monitor functionality remains unchanged.

Inspect the existing project architecture before implementation. Reuse existing models, controllers, services, and validation conventions.

At completion, report every modified file, schema changes, API changes, and test results. Stop after this implementation.

**What Code0 produced:**
It successfully created the MongoDB scheam and also add the fieds whenever possible but it does one mistake in the monitor controlle but immediately after changing specify that Done some wrong edit and perform git diff by granting the acsess from me 

**What I verified:**
I cant able to verifiy what was the changed by the CodeZero because that chat was terminated and goes from the Code0 chat history and whenever i open the chat it shows me the pending task when the token is over ,it is not showing me the current code history 

**What Code0 got wrong / what I changed myself:**
IT did some mistake in the monitor controller and remove the chat history

**Outcome:**
It successfully created the MongoDB Schema and integrate the Statuscode and Auto-healing-bar whenever applied 

-
**My personal experience**
My personal experience with the application is very bad as it is taking lot of time only for thinking and generating the code which is generate by the another LLM like Chatgpt in 1 minutes,it almost takes 15 minutes of my time and ends up making the additional folder with no codes in it 

It also struggle with the task as sometime it gets generate the wrong or edit in the wrong way and need to again check the logs and commit of github to solve that issue

Chat history is also very bad if the prompt or task is vey big then it sometime chat history completely wiped and dont show any trace of the that task chat,it only show the history of the first task.


Code0 token is also very limited it get exhausted very quickly and if it get exhausted it dont show the previous chat history and need to wait for the next 24 hours for the next tokens

**But the good thing is it is able to fix the issue when i report it**

If there are multiple tools avaliable then i will always prefer another tools rather then the Code0