# Deploying HeatIQ to Azure Container Apps

This is a one-time setup. After it, every merge to `main` builds an image,
pushes it to Azure Container Registry (ACR), and rolls it out automatically.

```
GitHub Actions --(OIDC)--> Azure
   build image  --push-->  ACR (heatiqacr.azurecr.io/heatiq:<sha>)
                                  |
                       Container Apps pulls image (managed identity)
                                  |
                        https://heatiq.<region>.azurecontainerapps.io
```

## 1. Create the resources

```bash
# Sweden Central: chosen for its low-carbon grid (see "Hosting region and
# carbon" in the root README). Norway East is a near-equal alternative.
RG=heatiq-rg; LOC=swedencentral; ACR=heatiqacr; ENV=heatiq-env; APP=heatiq

# Check that Container Apps is offered in the region before creating anything.
# The output should include "Sweden Central".
az provider show -n Microsoft.App \
  --query "resourceTypes[?resourceType=='managedEnvironments'].locations[]" -o tsv

az group create -n $RG -l $LOC
az acr create -g $RG -n $ACR --sku Basic
az containerapp env create -g $RG -n $ENV -l $LOC

# The first deploy uses a public placeholder image. CI replaces it.
az containerapp create -g $RG -n $APP --environment $ENV \
  --image mcr.microsoft.com/k8se/quickstart:latest \
  --target-port 8000 --ingress external \
  --cpu 1 --memory 2Gi \
  --min-replicas 0 --max-replicas 1 \
  --system-assigned --registry-server $ACR.azurecr.io --registry-identity system
```

The following settings are deliberate choices:

- **`--max-replicas 1`**: uploads live in memory (`backend/app/data/store.py`). With 2+ replicas, a user's next request can reach a replica that never saw their upload. Raise this limit only after moving storage to Blob Storage.
- **`--min-replicas 0`**: scale to zero, so the app costs nothing when idle. The tradeoff is a cold start of a few seconds on the first request. The model is trained at image build time, which keeps cold starts short.
- **`--registry-identity system`**: the app pulls from ACR using its managed identity, so ACR has no admin password to manage.
- **Health probe**: set the liveness probe to `/api/health` in the portal or YAML. That endpoint never touches the model or data.

## 2. Let GitHub Actions log in with OIDC (no stored secrets)

```bash
APP_ID=$(az ad app create --display-name heatiq-github --query appId -o tsv)
az ad sp create --id $APP_ID
SUB=$(az account show --query id -o tsv)
# Least privilege: push images to this ACR, and update this resource group only.
az role assignment create --assignee $APP_ID --role AcrPush \
  --scope $(az acr show -n $ACR --query id -o tsv)
az role assignment create --assignee $APP_ID --role Contributor \
  --scope /subscriptions/$SUB/resourceGroups/$RG
# Trust tokens that GitHub issues for the main branch of YOUR repo.
az ad app federated-credential create --id $APP_ID --parameters '{
  "name": "github-main",
  "issuer": "https://token.actions.githubusercontent.com",
  "subject": "repo:<OWNER>/<REPO>:environment:production",
  "audiences": ["api://AzureADTokenExchange"]
}'
```

The subject ends in `environment:production` because the publish job declares
`environment: production`. GitHub then issues the token for the environment,
not for the branch.

## 3. Configure the GitHub repo

**Secrets** (Settings → Secrets and variables → Actions):

- `AZURE_CLIENT_ID` = `$APP_ID`
- `AZURE_TENANT_ID`
- `AZURE_SUBSCRIPTION_ID`

**Variables:**

- `ACR_NAME` = `heatiqacr`
- `CONTAINERAPP_NAME` = `heatiq`
- `AZURE_RESOURCE_GROUP` = `heatiq-rg`

Also create an Environment named `production`. You can add required reviewers
to it, so a human approves each deploy.

## Rollback

```bash
az containerapp update -g $RG -n $APP --image $ACR.azurecr.io/heatiq:<previous-sha>
```

Images are tagged with commit SHAs, so a rollback is just a redeploy of an
older tag.
