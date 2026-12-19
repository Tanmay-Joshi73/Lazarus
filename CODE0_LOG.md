## Entry 1: Probe function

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