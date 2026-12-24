#Requires -Version 5.1
<#
.SYNOPSIS
    Runs BioGraph Studio locally: Neo4j, Keycloak, the API, the assistant service and the
    web application, as containers.

.DESCRIPTION
    start    Starts every service and waits until each one is healthy. The default.
    stop     Stops every service. Nothing is removed, so the graph stays where it is.
    rebuild  Builds the API and web images from the source as it stands, then starts.
    status   Shows what is running and what the API says about the database.

    The images are built with the stack stopped, because a build and a running Neo4j
    compete for the memory of a small machine. The Keycloak container is never recreated:
    it keeps the realm in its own filesystem, so recreating it would lose local changes.

.EXAMPLE
    ./scripts/app.ps1
    Starts everything, building the images only if they are missing.

.EXAMPLE
    ./scripts/app.ps1 rebuild
    Rebuilds the images from the current source, then starts everything.
#>
[CmdletBinding()]
param(
    [ValidateSet('start', 'stop', 'rebuild', 'status')]
    [string]$Command = 'start'
)

$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)

$Images = @('biograph-api:local', 'biograph-web:local')
$Urls = [ordered]@{
    'Application'   = 'http://localhost:4200'
    'API reference' = 'http://localhost:8000/docs'
    'Neo4j Browser' = 'http://localhost:7474'
    'Keycloak'      = 'http://localhost:8080'
}

function Invoke-Compose {
    param([Parameter(Mandatory = $true)][string[]]$Arguments)
    & docker compose --profile app @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "docker compose $($Arguments -join ' ') failed with exit code $LASTEXITCODE"
    }
}

function Test-Image {
    param([Parameter(Mandatory = $true)][string]$Name)
    & docker image inspect $Name > $null 2> $null
    return $LASTEXITCODE -eq 0
}

function Build-Images {
    Write-Host 'Building the images with the stack stopped, which takes a few minutes.'
    Invoke-Compose @('stop')
    Invoke-Compose @('build')
}

function Start-Stack {
    # Neo4j and Keycloak first, as they are: the API and the assistant need both to answer.
    Invoke-Compose @('up', '-d', '--wait', '--no-recreate', 'neo4j', 'keycloak')
    # Then the three services built from this source, without their dependencies: naming a
    # dependency here would let Compose recreate the Keycloak container along the way.
    Invoke-Compose @('up', '-d', '--wait', '--no-deps', 'api', 'agent', 'web')
    Write-Host ''
    Write-Host 'BioGraph Studio is running.'
    foreach ($name in $Urls.Keys) {
        Write-Host ('  {0,-14} {1}' -f $name, $Urls[$name])
    }
    Write-Host ''
    Write-Host 'Sign in as viewer, curator or admin, with the password set in .env as'
    Write-Host 'BIOGRAPH_USER_PASSWORD. Stop everything with: ./scripts/app.ps1 stop'
}

if (-not (Test-Path '.env')) {
    throw 'No .env file. Copy .env.example to .env and set your own passwords and keys.'
}

switch ($Command) {
    'start' {
        $missing = @($Images | Where-Object { -not (Test-Image $_) })
        if ($missing.Count -gt 0) {
            Write-Host "Missing images: $($missing -join ', ')"
            Build-Images
        }
        Start-Stack
    }
    'rebuild' {
        Build-Images
        Start-Stack
    }
    'stop' {
        Invoke-Compose @('stop')
        Write-Host 'Stopped. The graph and the accounts are kept.'
    }
    'status' {
        Invoke-Compose @('ps')
        try {
            Invoke-RestMethod 'http://localhost:8000/health' -TimeoutSec 10 | Format-List
        }
        catch {
            Write-Host 'The API is not answering. Start it with: ./scripts/app.ps1'
        }
    }
}
