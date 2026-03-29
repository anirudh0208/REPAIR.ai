# 🔧 Broken App Backup - For Demo Restoration

## Purpose
This folder contains the **original broken state** of the broken-app for demo purposes.

## How to Use for Demo

### Before Demo:
```powershell
# Copy backup to broken-app (reset to broken state)
Copy-Item -Path "examples\broken-app-backup\*" -Destination "examples\broken-app\" -Recurse -Force

# Delete node_modules to ensure fresh npm install
Remove-Item -Path "examples\broken-app\node_modules" -Recurse -Force -ErrorAction SilentlyContinue
```

### During Demo:
1. Show the judges the **BEFORE state** (this backup)
2. Run `npm run demo` to let REPAIR.ai fix it
3. Show the **AFTER state** (fixed broken-app)

## Intentional Bugs

### Package.json Bugs (npm install fails):
| Bug | Typo | Correct |
|-----|------|---------|
| 1 | `lodsh` | `lodash` |
| 2 | `expres` | `express` |
| 3 | `axois` | `axios` |

### TypeScript Bugs (tsc fails):
| File | Bug | Description |
|------|-----|-------------|
| utils.ts:16 | Type mismatch | `const fullName: number = template_string` |
| utils.ts:17 | Return type | Returning number but function returns string |
| utils.ts:27 | Missing return | Function should return but doesn't |

## Quick Commands

```powershell
# Reset broken-app to broken state
xcopy /E /Y /I "examples\broken-app-backup" "examples\broken-app"

# Run REPAIR.ai demo
npm run demo

# Verify fix worked
cd examples\broken-app && npm install && npm run build
```
