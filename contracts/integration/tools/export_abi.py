#!/usr/bin/env python3
"""Copies the ABIs of the deployed contracts out of the artifacts of contracts/core and contracts/market
into contracts/integration/abi/<Contract>.json. Run from anywhere after `forge build` in both projects."""
import json
import pathlib

HERE = pathlib.Path(__file__).resolve().parent.parent
SOURCES = {
    "Collection": "../core/out/Collection.sol/Collection.json",
    "TestnetCollection": "../core/out/TestnetCollection.sol/TestnetCollection.json",
    "Renderer": "../core/out/Renderer.sol/Renderer.json",
    "PlaceholderRenderer": "../core/out/PlaceholderRenderer.sol/PlaceholderRenderer.json",
    "IRenderer": "../core/out/IRenderer.sol/IRenderer.json",
    "Token": "../market/out/Token.sol/Token.json",
    "Hook": "../market/out/Hook.sol/Hook.json",
    "TestnetHook": "../market/out/TestnetHook.sol/TestnetHook.json",
}

def main() -> None:
    out = HERE / "abi"
    out.mkdir(exist_ok=True)
    for name, rel in SOURCES.items():
        artifact = json.loads((HERE / rel).read_text())
        (out / f"{name}.json").write_text(json.dumps(artifact["abi"], indent=2) + "\n")
        print(f"{name}: {len(artifact['abi'])} entries")

if __name__ == "__main__":
    main()
