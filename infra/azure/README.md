# Deploying HeatIQ to Azure Container Apps

This is a one-time setup. After it, every merge to `main` builds an image,
pushes it to Azure Container Registry (ACR), and rolls it out automatically.

**Current deployment:** https://heatiq.gentlecoast-7d1906c2.swedencentral.azurecontainerapps.io
(resource group `heatiq-rg`, Sweden Central).

```
GitHub Actions --(OIDC, managed identity)--> Azure
   build image  --push-->  ACR (heatiqacr.azurecr.io/heatiq:<sha>)
                                  |
                       Container Apps pulls image (app's own managed identity)
                                  |
                        https://heatiq.<id>.swedencentral.azurecontainerapps.io
```

## 0. Prerequisites

- **Azure CLI:** on Ubuntu, install it from Microsoft's apt repository (see the [Microsoft docs](https://learn.microsoft.com/cli/azure/install-azure-cli-linux)). In a Codespace, sign in with `az login --use-device-code`.
- **Subscription:** use one you're allowed to bill personal projects to, and select it with `az account set --subscription "<name>"`.
- **Resource providers:** a new subscription needs these registered once.

```bash
for ns in Microsoft.App Microsoft.ContainerRegistry Microsoft.ManagedIdentity; do
  az provider register -n $ns --wait
done
```

## 1. Create the resources

```bash
# Sweden Central: chosen for its low-carbon grid (see "Hosting region and
# carbon" in the root README). Norway East is a near-equal alternative.
RG=heatiq-rg; LOC=swedencentral; ACR=heatiqacr; ENV=heatiq-env; APP=heatiq

# Check that Container Apps is offered in the region before creating anything.
az provider show -n Microsoft.App \
  --query "resourceTypes[?resourceType=='managedEnvironments'].locations[]" -o tsv | grep -i sweden

az acr check-name -n $ACR            # registry names are globally unique
az group create -n $RG -l $LOC --tags project=heatiq
az acr create -g $RG -n $ACR --sku Basic -l $LOC
# --logs-destination none: no Log Analytics workspace (no log-storage cost).
# Live logs still work: `az containerapp logs show -g $RG -n $APP --follow`.
az containerapp env create -g $RG -n $ENV -l $LOC --logs-destination none

# Push a first image so the app starts with HeatIQ, not a placeholder.
SHA=$(git rev-parse --short HEAD)
docker build -t $ACR.azurecr.io/heatiq:$SHA .
az acr login -n $ACR && docker push $ACR.azurecr.io/heatiq:$SHA

az containerapp create -g $RG -n $APP --environment $ENV \
  --image $ACR.azurecr.io/heatiq:$SHA \
  --registry-server $ACR.azurecr.io --registry-identity system --system-assigned \
  --target-port 8000 --ingress external \
  --cpu 1 --memory 2Gi --min-replicas 0 --max-replicas 1
```

The following settings are deliberate choices:

- **`--max-replicas 1`**: uploads live in memory (`backend/app/data/store.py`). With 2+ replicas, a user's next request can reach a replica that never saw their upload. Raise this limit only after moving storage to Blob Storage.
- **`--min-replicas 0`**: scale to zero, so the app costs nothing when idle. The tradeoff is a cold start of a few seconds on the first request. The model is trained at image build time, which keeps cold starts short.
- **`--registry-identity system`**: the app pulls from ACR using its own managed identity, so ACR has no admin password to manage.
- **Health probe**: Container Apps uses a default TCP probe. Optionally, point the liveness probe at `/api/health`, which never touches the model or data.

## 2. Let GitHub Actions sign in (OIDC, no stored passwords)

We use a **user-assigned managed identity** with a federated credential,
rather than an Entra ID app registration:

- **It's a resource inside the subscription.** It needs no permission to register apps in the directory. That matters in university and corporate tenants, where users often can't create app registrations.
- **It's deleted with the resource group,** so there's nothing left behind in the directory.

```bash
az identity create -g $RG -n heatiq-github -l $LOC
PRINCIPAL_ID=$(az identity show -g $RG -n heatiq-github --query principalId -o tsv)

# Trust ONLY tokens GitHub issues to this repo's `production` environment.
az identity federated-credential create -g $RG --identity-name heatiq-github \
  -n github-production \
  --issuer https://token.actions.githubusercontent.com \
  --subject "repo:Data-Laur@227709007/HeatIQ@1468953005:environment:production" \
  --audiences api://AzureADTokenExchange

# Least privilege: push images, update THIS app, read the resource group.
role() { az role assignment create --assignee-object-id $PRINCIPAL_ID \
  --assignee-principal-type ServicePrincipal --role "$1" --scope "$2"; }
role AcrPush     $(az acr show -n $ACR --query id -o tsv)
role Contributor $(az containerapp show -g $RG -n $APP --query id -o tsv)
role Reader      $(az group show -n $RG --query id -o tsv)
```

**The subject must match GitHub's token exactly.** This repo's tokens use the
immutable-ID format, `owner@<owner-id>/repo@<repo-id>`, which survives renames.
If sign-in fails with `AADSTS700213`, copy the subject from that error message
into the credential.

The subject ends in `environment:production` because the publish job declares
`environment: production`. GitHub then issues the token for the environment,
not for the branch, so restricting that environment to `main` (step 3) is what
stops other branches from deploying.

## 3. Configure the GitHub repo (web UI)

A Codespace's built-in GitHub token can't manage secrets or environments, so
do this part in the browser.

1. Go to **Settings → Environments → New environment** and name it `production`.
2. Under **Deployment branches and tags**, choose "Selected branches and tags" and add `main`.
3. Optionally, add yourself as a **required reviewer**, so a person approves each deploy.
4. In the same environment, add these **Environment secrets**:

   | Secret | Value |
   |---|---|
   | `AZURE_CLIENT_ID` | `az identity show -g heatiq-rg -n heatiq-github --query clientId -o tsv` |
   | `AZURE_TENANT_ID` | `az account show --query tenantId -o tsv` |
   | `AZURE_SUBSCRIPTION_ID` | `az account show --query id -o tsv` |

5. Add these **Environment variables**:

   | Variable | Value |
   |---|---|
   | `ACR_NAME` | `heatiqacr` |
   | `CONTAINERAPP_NAME` | `heatiq` |
   | `AZURE_RESOURCE_GROUP` | `heatiq-rg` |

These IDs aren't passwords; the federated credential is what grants access.
They're stored as secrets anyway, as good hygiene.

## Costs

| Resource | Approximate cost |
|---|---|
| ACR Basic | about $5/month |
| Container App | consumption plan; the monthly free grant covers light use, and it costs nothing while scaled to zero |
| Container Apps environment and managed identities | no charge |

## Rollback

```bash
az containerapp update -g $RG -n $APP --image $ACR.azurecr.io/heatiq:<previous-sha>
```

Images are tagged with commit SHAs, so a rollback is just a redeploy of an
older tag.

## Tear down

```bash
az group delete -n heatiq-rg   # deletes everything above, including the identity
```
