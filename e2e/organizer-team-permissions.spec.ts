import { test, expect, type APIRequestContext } from "@playwright/test";

const PASSWORD = "DevPassword123!";

async function createOrganizer(request: APIRequestContext, label: string) {
  const email = `e2e-team-${label}-${Date.now()}@example.com`;
  const signup = await request.post("/api/auth/signup", {
    data: { acceptedTerms: true,
      email,
      password: PASSWORD,
      fullName: `E2E Team ${label}`,
      userType: "organizer",
    },
  });
  expect(signup.status(), `organizer signup failed: ${await signup.text()}`).toBe(201);
  const payload = await signup.json();
  expect(payload.token).toBeTruthy();

  // Organizer routes are intentionally gated until the organization profile is complete.
  const profile = await request.put("/api/organizer/profile", {
    headers: { Authorization: `Bearer ${payload.token}` },
    data: {
      businessType: "Private Limited",
      address: "12 Ashram Road, Navrangpura",
      city: "Ahmedabad",
      state: "Gujarat",
      country: "India",
      description: "Organizer created for team permission regression coverage.",
      website: "https://example.com",
      slug: email.split("@")[0],
      publicProfileEnabled: false,
    },
  });
  expect(profile.status(), `organizer profile setup failed: ${await profile.text()}`).toBe(200);

  const organizerId = payload.user?.roles?.organizer?.[0]?.organizerId as string | undefined;
  expect(organizerId, "signup should provision an organizer membership").toBeTruthy();
  return { token: payload.token as string, organizerId: organizerId! };
}

test.describe("Organizer team permissions and tenant isolation", () => {
  test("prevents cross-organizer member access and protects the last active owner", async ({ request }) => {
    const first = await createOrganizer(request, "first");
    const second = await createOrganizer(request, "second");
    const firstAuth = { Authorization: `Bearer ${first.token}` };
    const secondAuth = { Authorization: `Bearer ${second.token}` };

    const ownMembersResponse = await request.get(`/api/organizer-members/${first.organizerId}`, {
      headers: firstAuth,
    });
    expect(ownMembersResponse.status(), await ownMembersResponse.text()).toBe(200);
    const ownMembers = (await ownMembersResponse.json()).members as Array<{
      id: string;
      organizerId: string;
      role: string;
      status: string;
    }>;
    const owner = ownMembers.find((member) => member.role === "owner" && member.status === "active");
    expect(owner, "new organizer should have an active owner membership").toBeTruthy();
    expect(owner!.organizerId).toBe(first.organizerId);

    const otherMembersResponse = await request.get(`/api/organizer-members/${second.organizerId}`, {
      headers: firstAuth,
    });
    expect(otherMembersResponse.status()).toBe(404);

    const secondMembersResponse = await request.get(`/api/organizer-members/${second.organizerId}`, {
      headers: secondAuth,
    });
    expect(secondMembersResponse.status(), await secondMembersResponse.text()).toBe(200);
    const secondMembers = (await secondMembersResponse.json()).members as Array<{
      id: string;
      role: string;
      status: string;
    }>;
    const secondOwner = secondMembers.find((member) => member.role === "owner" && member.status === "active");
    expect(secondOwner, "second organizer should have an active owner membership").toBeTruthy();

    const crossTenantRoleChange = await request.patch(
      `/api/organizer-members/member/${secondOwner!.id}`,
      { headers: firstAuth, data: { role: "admin" } },
    );
    expect(crossTenantRoleChange.status(), await crossTenantRoleChange.text()).toBe(403);

    const crossTenantRemoval = await request.delete(
      `/api/organizer-members/member/${secondOwner!.id}`,
      { headers: firstAuth },
    );
    expect(crossTenantRemoval.status()).toBe(403);

    const demoteLastOwner = await request.patch(
      `/api/organizer-members/member/${owner!.id}`,
      { headers: firstAuth, data: { role: "admin" } },
    );
    expect(demoteLastOwner.status(), await demoteLastOwner.text()).toBe(409);

    const removeLastOwner = await request.delete(
      `/api/organizer-members/member/${owner!.id}`,
      { headers: firstAuth },
    );
    expect(removeLastOwner.status(), await removeLastOwner.text()).toBe(409);

    const afterChecks = await request.get(`/api/organizer-members/${first.organizerId}`, {
      headers: firstAuth,
    });
    expect(afterChecks.status()).toBe(200);
    const finalMembers = (await afterChecks.json()).members as Array<{
      id: string;
      role: string;
      status: string;
    }>;
    expect(finalMembers.some((member) => member.id === owner!.id && member.role === "owner" && member.status === "active")).toBe(true);
  });

  test("team removal requires explicit confirmation and persists only after confirmation", async ({ page, request }) => {
    const organizer = await createOrganizer(request, "remove-confirmation");
    const auth = { Authorization: `Bearer ${organizer.token}` };
    const invitedEmail = `e2e-removal-target-${Date.now()}@example.com`;
    const membersPath = `/api/organizer-members/${organizer.organizerId}`;
    const invite = await request.post(membersPath, { headers: auth, data: { invitedEmail, role: "operations" } });
    expect(invite.status(), `member invite failed: ${await invite.text()}`).toBe(201);
    const memberId = (await invite.json()).member.id as string;

    await page.addInitScript((token) => localStorage.setItem("eventpass_token", token), organizer.token);
    await page.goto("/organizer/team");
    await expect(page.getByRole("heading", { name: "Team", exact: true })).toBeVisible();
    const emailText = page.getByText(invitedEmail, { exact: true });
    await expect(emailText).toBeVisible();
    await page.getByRole("button", { name: `Actions for ${invitedEmail}` }).click();
    await page.getByRole("menuitem", { name: "Remove" }).click();

    const confirmation = page.getByRole("alertdialog");
    await expect(confirmation).toBeVisible();
    await expect(confirmation.getByText(new RegExp(invitedEmail))).toBeVisible();
    await confirmation.getByRole("button", { name: "Cancel" }).click();
    await expect(confirmation).toHaveCount(0);
    let membersResponse = await request.get(membersPath, { headers: auth });
    expect(membersResponse.status()).toBe(200);
    expect((await membersResponse.json()).members.some((member: { id: string }) => member.id === memberId)).toBe(true);

    await page.getByRole("button", { name: `Actions for ${invitedEmail}` }).click();
    await page.getByRole("menuitem", { name: "Remove" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove member" }).click();
    await expect(emailText).toHaveCount(0);
    membersResponse = await request.get(membersPath, { headers: auth });
    expect(membersResponse.status()).toBe(200);
    expect((await membersResponse.json()).members.some((member: { id: string }) => member.id === memberId)).toBe(false);
  });
});
