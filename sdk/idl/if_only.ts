/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/if_only.json`.
 */
export type IfOnly = {
  "address": "HnUBnTfGvLezvU7VgsZu9y6bb3yhzK8CaMWrCkwh8ngt",
  "metadata": {
    "name": "ifOnly",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "If Only: perps that only exist if. Conditional worlds, branch perps and a pm-AMM on Solana."
  },
  "instructions": [
    {
      "name": "claimBond",
      "discriminator": [
        173,
        34,
        157,
        61,
        45,
        120,
        246,
        11
      ],
      "accounts": [
        {
          "name": "creator",
          "signer": true,
          "relations": [
            "event"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        },
        {
          "name": "vaultUsdc",
          "writable": true
        },
        {
          "name": "creatorUsdc",
          "writable": true
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "tokenProgram"
        }
      ],
      "args": []
    },
    {
      "name": "claimFees",
      "discriminator": [
        82,
        251,
        233,
        156,
        12,
        52,
        184,
        202
      ],
      "accounts": [
        {
          "name": "claimant",
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        },
        {
          "name": "escrow",
          "writable": true
        },
        {
          "name": "claimantUsdc",
          "writable": true
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "tokenProgram"
        }
      ],
      "args": []
    },
    {
      "name": "closeAccount",
      "docs": [
        "Remaining account 0 (v3, when someone else paid the rent): the account's rent payer, writable."
      ],
      "discriminator": [
        125,
        255,
        149,
        14,
        110,
        34,
        72,
        24
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true,
          "relations": [
            "acct"
          ]
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        },
        {
          "name": "acct",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "createEvent",
      "discriminator": [
        49,
        219,
        29,
        203,
        22,
        98,
        100,
        87
      ],
      "accounts": [
        {
          "name": "creator",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "config.next_event_id",
                "account": "config"
              }
            ]
          }
        },
        {
          "name": "escrow",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  115,
                  99,
                  114,
                  111,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "config.next_event_id",
                "account": "config"
              }
            ]
          }
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "vaultUsdc",
          "writable": true
        },
        {
          "name": "creatorUsdc",
          "docs": [
            "The creator's USDC account, for the bond. Not needed when the admin creates the event."
          ],
          "writable": true,
          "optional": true
        },
        {
          "name": "tokenProgram"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "createEventArgs"
            }
          }
        }
      ]
    },
    {
      "name": "createReality",
      "discriminator": [
        109,
        246,
        170,
        145,
        76,
        36,
        216,
        222
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  0,
                  0,
                  0,
                  0,
                  0,
                  0,
                  0,
                  0
                ]
              }
            ]
          }
        },
        {
          "name": "escrow",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  115,
                  99,
                  114,
                  111,
                  119
                ]
              },
              {
                "kind": "const",
                "value": [
                  0,
                  0,
                  0,
                  0,
                  0,
                  0,
                  0,
                  0
                ]
              }
            ]
          }
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "vaultUsdc",
          "writable": true
        },
        {
          "name": "tokenProgram"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "createRealityArgs"
            }
          }
        }
      ]
    },
    {
      "name": "growOracle",
      "docs": [
        "Admin: adds the prev_publish_time history extension to an Oracle created before v4."
      ],
      "discriminator": [
        133,
        114,
        228,
        178,
        23,
        144,
        126,
        207
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "oracle",
          "docs": [
            "Only init_oracle creates Oracle accounts (one PDA per asset), so owner + discriminator identify it."
          ],
          "writable": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "initConfig",
      "discriminator": [
        23,
        235,
        115,
        232,
        168,
        96,
        1,
        231
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "vaultUsdc",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116,
                  95,
                  117,
                  115,
                  100,
                  99
                ]
              }
            ]
          }
        },
        {
          "name": "tokenProgram"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "initConfigArgs"
            }
          }
        }
      ]
    },
    {
      "name": "initOracle",
      "discriminator": [
        78,
        100,
        33,
        183,
        96,
        207,
        60,
        91
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "oracle",
          "writable": true
        },
        {
          "name": "pythAccount"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "assetId",
          "type": "u8"
        },
        {
          "name": "symbol",
          "type": {
            "array": [
              "u8",
              8
            ]
          }
        },
        {
          "name": "feedId",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "source",
          "type": "u8"
        }
      ]
    },
    {
      "name": "land",
      "docs": [
        "Remaining accounts (when positions move): Reality's price accounts."
      ],
      "discriminator": [
        34,
        112,
        208,
        19,
        65,
        226,
        42,
        230
      ],
      "accounts": [
        {
          "name": "cranker",
          "docs": [
            "The owner, or anyone after LAND_OWNER_WINDOW; pays for the owner's Reality account if one is needed."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        },
        {
          "name": "acct",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "owner"
        },
        {
          "name": "reality",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  0,
                  0,
                  0,
                  0,
                  0,
                  0,
                  0,
                  0
                ]
              }
            ]
          }
        },
        {
          "name": "realityAcct",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  0,
                  0,
                  0,
                  0,
                  0,
                  0,
                  0,
                  0
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "escrow",
          "writable": true
        },
        {
          "name": "realityEscrow",
          "writable": true
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "tokenProgram"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "landV2",
      "docs": [
        "v3: `land` with a separate payer for the owner's Reality account (the fee relayer for a wallet with no",
        "SOL); the payer is recorded and gets the rent back when the account closes."
      ],
      "discriminator": [
        215,
        86,
        253,
        216,
        234,
        215,
        99,
        231
      ],
      "accounts": [
        {
          "name": "cranker",
          "docs": [
            "The owner, or anyone after LAND_OWNER_WINDOW."
          ],
          "signer": true
        },
        {
          "name": "payer",
          "docs": [
            "v3: pays for the owner's Reality account if one is needed (e.g. the fee relayer) and is recorded as its",
            "rent payer, so the rent goes back to it when the account closes."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        },
        {
          "name": "acct",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "owner"
        },
        {
          "name": "reality",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  0,
                  0,
                  0,
                  0,
                  0,
                  0,
                  0,
                  0
                ]
              }
            ]
          }
        },
        {
          "name": "realityAcct",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  0,
                  0,
                  0,
                  0,
                  0,
                  0,
                  0,
                  0
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "escrow",
          "writable": true
        },
        {
          "name": "realityEscrow",
          "writable": true
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "tokenProgram"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "landVault",
      "discriminator": [
        237,
        204,
        207,
        220,
        11,
        210,
        61,
        184
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        },
        {
          "name": "reality",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  0,
                  0,
                  0,
                  0,
                  0,
                  0,
                  0,
                  0
                ]
              }
            ]
          }
        },
        {
          "name": "escrow",
          "writable": true
        },
        {
          "name": "realityEscrow",
          "writable": true
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "tokenProgram"
        }
      ],
      "args": []
    },
    {
      "name": "liquidate",
      "discriminator": [
        223,
        179,
        226,
        125,
        48,
        46,
        39,
        74
      ],
      "accounts": [
        {
          "name": "liquidator",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        },
        {
          "name": "acct",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              },
              {
                "kind": "account",
                "path": "acct.owner",
                "account": "worldAccount"
              }
            ]
          }
        },
        {
          "name": "liquidatorAcct",
          "docs": [
            "The liquidator's own account in this event; receives the caller reward in the same world."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              },
              {
                "kind": "account",
                "path": "liquidator"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "world",
          "type": "u8"
        }
      ]
    },
    {
      "name": "merge",
      "discriminator": [
        148,
        141,
        236,
        47,
        174,
        126,
        69,
        111
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true,
          "relations": [
            "acct"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        },
        {
          "name": "acct",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "escrow",
          "writable": true
        },
        {
          "name": "ownerUsdc",
          "docs": [
            "The owner's USDC account (source for split, destination for merge)."
          ],
          "writable": true
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "tokenProgram"
        }
      ],
      "args": [
        {
          "name": "usdc",
          "type": "u64"
        }
      ]
    },
    {
      "name": "openAccount",
      "discriminator": [
        101,
        152,
        91,
        243,
        176,
        36,
        189,
        101
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        },
        {
          "name": "acct",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "openAccountV2",
      "docs": [
        "v3: open_account with a separate rent payer (e.g. the fee relayer); only the payer gets the rent back."
      ],
      "discriminator": [
        45,
        190,
        110,
        102,
        197,
        186,
        203,
        81
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true
        },
        {
          "name": "payer",
          "docs": [
            "Pays the rent (e.g. the fee relayer, so a wallet with no SOL can trade); close_account refunds it here."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        },
        {
          "name": "acct",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "postPrice",
      "docs": [
        "Keeper/admin fallback for oracles with the manual source (local validator, tests)."
      ],
      "discriminator": [
        130,
        245,
        138,
        141,
        114,
        50,
        13,
        48
      ],
      "accounts": [
        {
          "name": "signer",
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "oracle",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "price",
          "type": "u64"
        },
        {
          "name": "conf",
          "type": "u64"
        },
        {
          "name": "ts",
          "type": "i64"
        }
      ]
    },
    {
      "name": "quoteSwap",
      "discriminator": [
        20,
        139,
        100,
        190,
        67,
        4,
        13,
        141
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "event",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "dir",
          "type": "u8"
        },
        {
          "name": "amountIn",
          "type": "u64"
        }
      ],
      "returns": {
        "defined": {
          "name": "swapQuote"
        }
      }
    },
    {
      "name": "reclaimRent",
      "docs": [
        "v3: the rent payer closes an empty or landed account it paid for and takes its rent back."
      ],
      "discriminator": [
        218,
        200,
        19,
        197,
        227,
        89,
        192,
        22
      ],
      "accounts": [
        {
          "name": "payer",
          "docs": [
            "The account's recorded rent payer."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        },
        {
          "name": "acct",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              },
              {
                "kind": "account",
                "path": "acct.owner",
                "account": "worldAccount"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "repricePool",
      "docs": [
        "Keeper: re-centres the pm-AMM at `target_p_bps` inside the vault's books (no value leaves the vault)."
      ],
      "discriminator": [
        172,
        88,
        59,
        51,
        6,
        169,
        210,
        241
      ],
      "accounts": [
        {
          "name": "keeper",
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "targetPBps",
          "type": "u16"
        }
      ]
    },
    {
      "name": "resolveManual",
      "discriminator": [
        64,
        38,
        4,
        174,
        253,
        126,
        73,
        213
      ],
      "accounts": [
        {
          "name": "resolver",
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "outcome",
          "type": "u8"
        }
      ]
    },
    {
      "name": "resolveOracle",
      "docs": [
        "Remaining account 0: the Pyth PriceUpdateV2 with prev_publish_time < resolve_ts <= publish_time."
      ],
      "discriminator": [
        88,
        89,
        32,
        52,
        205,
        171,
        184,
        249
      ],
      "accounts": [
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        },
        {
          "name": "oracle"
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "sample",
      "docs": [
        "Permissionless crank: reads the Pyth account and appends to the oracle history."
      ],
      "discriminator": [
        70,
        65,
        102,
        239,
        199,
        157,
        60,
        198
      ],
      "accounts": [
        {
          "name": "oracle",
          "writable": true
        },
        {
          "name": "pythAccount"
        }
      ],
      "args": []
    },
    {
      "name": "setFlags",
      "docs": [
        "Admin: v4 flags (legacy trade off, liquidation EMA time constant, re-pricing step)."
      ],
      "discriminator": [
        199,
        54,
        111,
        124,
        87,
        47,
        217,
        198
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "flagsArgs"
            }
          }
        }
      ]
    },
    {
      "name": "setGuards",
      "docs": [
        "Admin: v2 risk guards (oracle freshness for risk-increasing actions, keeper limits, resolver allowlist)."
      ],
      "discriminator": [
        203,
        250,
        26,
        87,
        124,
        253,
        90,
        74
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "guardsArgs"
            }
          }
        }
      ]
    },
    {
      "name": "setOracle",
      "discriminator": [
        186,
        128,
        81,
        104,
        74,
        79,
        18,
        224
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "oracle",
          "docs": [
            "Only init_oracle creates Oracle accounts (one PDA per asset), so owner + discriminator identify it."
          ],
          "writable": true
        },
        {
          "name": "pythAccount"
        }
      ],
      "args": [
        {
          "name": "source",
          "type": "u8"
        },
        {
          "name": "feedId",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "setParams",
      "discriminator": [
        27,
        234,
        178,
        52,
        147,
        2,
        187,
        141
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "paramsArgs"
            }
          }
        }
      ]
    },
    {
      "name": "slashBond",
      "discriminator": [
        143,
        246,
        51,
        243,
        88,
        198,
        217,
        48
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "split",
      "discriminator": [
        124,
        189,
        27,
        43,
        216,
        40,
        147,
        66
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true,
          "relations": [
            "acct"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        },
        {
          "name": "acct",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "escrow",
          "writable": true
        },
        {
          "name": "ownerUsdc",
          "docs": [
            "The owner's USDC account (source for split, destination for merge)."
          ],
          "writable": true
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "tokenProgram"
        }
      ],
      "args": [
        {
          "name": "usdc",
          "type": "u64"
        }
      ]
    },
    {
      "name": "swap",
      "discriminator": [
        248,
        198,
        158,
        145,
        225,
        117,
        135,
        200
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true,
          "relations": [
            "acct"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        },
        {
          "name": "acct",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "dir",
          "type": "u8"
        },
        {
          "name": "amountIn",
          "type": "u64"
        },
        {
          "name": "minOut",
          "type": "u64"
        }
      ]
    },
    {
      "name": "sweepRent",
      "docs": [
        "The rent payer, or the keeper for it: closes an account someone else paid for; the rent goes to the payer."
      ],
      "discriminator": [
        17,
        234,
        58,
        241,
        251,
        148,
        135,
        185
      ],
      "accounts": [
        {
          "name": "cranker",
          "docs": [
            "The account's rent payer, or the keeper on its behalf."
          ],
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "payer",
          "writable": true
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        },
        {
          "name": "acct",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              },
              {
                "kind": "account",
                "path": "acct.owner",
                "account": "worldAccount"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "trade",
      "discriminator": [
        178,
        144,
        26,
        216,
        241,
        187,
        206,
        130
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true,
          "relations": [
            "acct"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        },
        {
          "name": "acct",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "world",
          "type": "u8"
        },
        {
          "name": "marketIdx",
          "type": "u8"
        },
        {
          "name": "sizeDelta",
          "type": "i64"
        },
        {
          "name": "maxSlippageBps",
          "type": "u16"
        }
      ]
    },
    {
      "name": "tradeV2",
      "docs": [
        "v3: `trade` bounded by the worst acceptable fill price (highest for a buy, lowest for a sell)."
      ],
      "discriminator": [
        177,
        35,
        135,
        57,
        241,
        141,
        236,
        59
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true,
          "relations": [
            "acct"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        },
        {
          "name": "acct",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  99,
                  99,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "world",
          "type": "u8"
        },
        {
          "name": "marketIdx",
          "type": "u8"
        },
        {
          "name": "sizeDelta",
          "type": "i64"
        },
        {
          "name": "worstPrice",
          "type": "u64"
        }
      ]
    },
    {
      "name": "unwindBackstop",
      "docs": [
        "Keeper: shrinks the vault backstop's implicit position left by liquidations."
      ],
      "discriminator": [
        66,
        234,
        2,
        193,
        200,
        12,
        144,
        141
      ],
      "accounts": [
        {
          "name": "keeper",
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "world",
          "type": "u8"
        },
        {
          "name": "marketIdx",
          "type": "u8"
        },
        {
          "name": "sizeDelta",
          "type": "i64"
        }
      ]
    },
    {
      "name": "vaultAllocate",
      "discriminator": [
        54,
        207,
        110,
        127,
        205,
        226,
        224,
        84
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        },
        {
          "name": "escrow",
          "writable": true
        },
        {
          "name": "vaultUsdc",
          "writable": true
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "tokenProgram"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "vaultDeposit",
      "discriminator": [
        231,
        150,
        41,
        113,
        180,
        104,
        162,
        120
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "lp",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  108,
                  112
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "ownerUsdc",
          "writable": true
        },
        {
          "name": "vaultUsdc",
          "writable": true
        },
        {
          "name": "tokenProgram"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "usdc",
          "type": "u64"
        }
      ]
    },
    {
      "name": "vaultDonate",
      "docs": [
        "Anyone: adds USDC to the vault's free balance with no shares minted."
      ],
      "discriminator": [
        11,
        90,
        121,
        115,
        210,
        42,
        52,
        245
      ],
      "accounts": [
        {
          "name": "donor",
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "donorUsdc",
          "writable": true
        },
        {
          "name": "vaultUsdc",
          "writable": true
        },
        {
          "name": "tokenProgram"
        }
      ],
      "args": [
        {
          "name": "usdc",
          "type": "u64"
        }
      ]
    },
    {
      "name": "vaultReclaim",
      "discriminator": [
        210,
        105,
        79,
        161,
        88,
        9,
        175,
        111
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "event",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  118,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "event.id",
                "account": "event"
              }
            ]
          }
        },
        {
          "name": "escrow",
          "writable": true
        },
        {
          "name": "vaultUsdc",
          "writable": true
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "tokenProgram"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "vaultWithdraw",
      "discriminator": [
        98,
        28,
        187,
        98,
        87,
        69,
        46,
        64
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true,
          "relations": [
            "lp"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "lp",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  108,
                  112
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "ownerUsdc",
          "writable": true
        },
        {
          "name": "vaultUsdc",
          "writable": true
        },
        {
          "name": "tokenProgram"
        }
      ],
      "args": [
        {
          "name": "shares",
          "type": "u128"
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "config",
      "discriminator": [
        155,
        12,
        170,
        224,
        30,
        250,
        204,
        130
      ]
    },
    {
      "name": "event",
      "discriminator": [
        125,
        192,
        125,
        158,
        9,
        115,
        152,
        233
      ]
    },
    {
      "name": "lpPosition",
      "discriminator": [
        105,
        241,
        37,
        200,
        224,
        2,
        252,
        90
      ]
    },
    {
      "name": "oracle",
      "discriminator": [
        139,
        194,
        131,
        179,
        140,
        179,
        229,
        244
      ]
    },
    {
      "name": "vault",
      "discriminator": [
        211,
        8,
        232,
        43,
        2,
        152,
        117,
        119
      ]
    },
    {
      "name": "worldAccount",
      "discriminator": [
        229,
        40,
        185,
        126,
        239,
        246,
        156,
        119
      ]
    }
  ],
  "events": [
    {
      "name": "accountClosed",
      "discriminator": [
        19,
        250,
        79,
        236,
        91,
        80,
        148,
        48
      ]
    },
    {
      "name": "accountOpened",
      "discriminator": [
        250,
        89,
        39,
        67,
        35,
        119,
        126,
        63
      ]
    },
    {
      "name": "backstopUnwound",
      "discriminator": [
        151,
        71,
        82,
        38,
        142,
        191,
        173,
        204
      ]
    },
    {
      "name": "bondClaimed",
      "discriminator": [
        4,
        151,
        48,
        253,
        112,
        78,
        238,
        101
      ]
    },
    {
      "name": "bondSlashed",
      "discriminator": [
        59,
        7,
        252,
        195,
        234,
        156,
        42,
        54
      ]
    },
    {
      "name": "configUpdated",
      "discriminator": [
        40,
        241,
        230,
        122,
        11,
        19,
        198,
        194
      ]
    },
    {
      "name": "eventCreated",
      "discriminator": [
        59,
        186,
        199,
        175,
        242,
        25,
        238,
        94
      ]
    },
    {
      "name": "feesClaimed",
      "discriminator": [
        22,
        104,
        110,
        222,
        38,
        157,
        14,
        62
      ]
    },
    {
      "name": "flagsUpdated",
      "discriminator": [
        222,
        95,
        47,
        56,
        236,
        210,
        207,
        43
      ]
    },
    {
      "name": "landed",
      "discriminator": [
        150,
        49,
        54,
        234,
        26,
        218,
        130,
        103
      ]
    },
    {
      "name": "liquidated",
      "discriminator": [
        231,
        57,
        55,
        75,
        0,
        170,
        246,
        68
      ]
    },
    {
      "name": "merged",
      "discriminator": [
        57,
        129,
        241,
        73,
        156,
        41,
        126,
        251
      ]
    },
    {
      "name": "oracleGrown",
      "discriminator": [
        153,
        131,
        201,
        233,
        147,
        117,
        109,
        205
      ]
    },
    {
      "name": "oracleUpdated",
      "discriminator": [
        138,
        9,
        51,
        219,
        228,
        198,
        11,
        147
      ]
    },
    {
      "name": "poolRepriced",
      "discriminator": [
        232,
        40,
        189,
        31,
        213,
        101,
        29,
        134
      ]
    },
    {
      "name": "pricePosted",
      "discriminator": [
        166,
        13,
        249,
        195,
        250,
        145,
        213,
        229
      ]
    },
    {
      "name": "resolved",
      "discriminator": [
        148,
        46,
        187,
        66,
        35,
        1,
        255,
        147
      ]
    },
    {
      "name": "split",
      "discriminator": [
        55,
        233,
        140,
        115,
        4,
        68,
        196,
        35
      ]
    },
    {
      "name": "swapped",
      "discriminator": [
        217,
        52,
        52,
        83,
        147,
        135,
        96,
        109
      ]
    },
    {
      "name": "traded",
      "discriminator": [
        225,
        202,
        73,
        175,
        147,
        43,
        160,
        150
      ]
    },
    {
      "name": "vaultAllocated",
      "discriminator": [
        140,
        221,
        99,
        243,
        252,
        108,
        15,
        170
      ]
    },
    {
      "name": "vaultDeposited",
      "discriminator": [
        59,
        62,
        43,
        200,
        220,
        104,
        100,
        67
      ]
    },
    {
      "name": "vaultDonated",
      "discriminator": [
        53,
        95,
        217,
        226,
        37,
        182,
        241,
        205
      ]
    },
    {
      "name": "vaultLanded",
      "discriminator": [
        156,
        73,
        132,
        185,
        187,
        246,
        184,
        98
      ]
    },
    {
      "name": "vaultWithdrawn",
      "discriminator": [
        238,
        9,
        219,
        172,
        188,
        77,
        72,
        104
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "notAdmin",
      "msg": "Only the admin can do this"
    },
    {
      "code": 6001,
      "name": "notKeeper",
      "msg": "Only the keeper or admin can post prices"
    },
    {
      "code": 6002,
      "name": "notResolver",
      "msg": "Only this event's resolver can resolve it"
    },
    {
      "code": 6003,
      "name": "notFeeClaimant",
      "msg": "Only the protocol fee account or the event creator can claim fees"
    },
    {
      "code": 6004,
      "name": "notCreator",
      "msg": "Only the event creator can do this"
    },
    {
      "code": 6005,
      "name": "paused",
      "msg": "Trading is paused"
    },
    {
      "code": 6006,
      "name": "badParams",
      "msg": "A parameter is out of range"
    },
    {
      "code": 6007,
      "name": "badFeeSplit",
      "msg": "Fee split must add up to 100%"
    },
    {
      "code": 6008,
      "name": "badAsset",
      "msg": "Unknown asset"
    },
    {
      "code": 6009,
      "name": "oracleMismatch",
      "msg": "This oracle is not for the expected asset"
    },
    {
      "code": 6010,
      "name": "pythAccountMismatch",
      "msg": "The price account does not belong to this oracle"
    },
    {
      "code": 6011,
      "name": "pythNotPriceUpdate",
      "msg": "The price account is not a Pyth price update"
    },
    {
      "code": 6012,
      "name": "pythNotVerified",
      "msg": "The Pyth price update is not fully verified"
    },
    {
      "code": 6013,
      "name": "pythFeedMismatch",
      "msg": "The Pyth price update is for a different feed"
    },
    {
      "code": 6014,
      "name": "badPrice",
      "msg": "The oracle price is not positive"
    },
    {
      "code": 6015,
      "name": "stalePrice",
      "msg": "The oracle price is stale; try again in a few seconds"
    },
    {
      "code": 6016,
      "name": "manualOracleDisabled",
      "msg": "Manual price posting is disabled for this oracle"
    },
    {
      "code": 6017,
      "name": "badPriceTimestamp",
      "msg": "A posted price must be newer than the last one and not in the future"
    },
    {
      "code": 6018,
      "name": "missingPriceAccounts",
      "msg": "Price accounts for this event's markets are missing or out of order"
    },
    {
      "code": 6019,
      "name": "textTooLong",
      "msg": "Question or source URL is too long"
    },
    {
      "code": 6020,
      "name": "badMarkets",
      "msg": "An event needs 1 to 3 markets with distinct assets"
    },
    {
      "code": 6021,
      "name": "badTimes",
      "msg": "Close time must be in the future and no later than the resolve time"
    },
    {
      "code": 6022,
      "name": "badProbability",
      "msg": "Starting probability must be between 1% and 99%"
    },
    {
      "code": 6023,
      "name": "allocTooSmall",
      "msg": "The vault allocation is too small to seed the pool"
    },
    {
      "code": 6024,
      "name": "allocTooLarge",
      "msg": "The vault allocation is above the limit for public events"
    },
    {
      "code": 6025,
      "name": "vaultInsufficientFree",
      "msg": "The vault does not have enough free USDC"
    },
    {
      "code": 6026,
      "name": "badEventId",
      "msg": "Reality already exists or the event id is wrong"
    },
    {
      "code": 6027,
      "name": "eventNotOpen",
      "msg": "This event is not open"
    },
    {
      "code": 6028,
      "name": "eventNotResolved",
      "msg": "This event is not resolved yet"
    },
    {
      "code": 6029,
      "name": "eventLanded",
      "msg": "This event has already landed"
    },
    {
      "code": 6030,
      "name": "realityNotAllowed",
      "msg": "This is not allowed on Reality"
    },
    {
      "code": 6031,
      "name": "tradingClosed",
      "msg": "Trading in this event's worlds has closed"
    },
    {
      "code": 6032,
      "name": "tooEarlyToResolve",
      "msg": "It is too early to resolve this event"
    },
    {
      "code": 6033,
      "name": "notOracleEvent",
      "msg": "This event is not resolved by an oracle"
    },
    {
      "code": 6034,
      "name": "notManualEvent",
      "msg": "This event is not resolved by hand"
    },
    {
      "code": 6035,
      "name": "noResolutionSample",
      "msg": "No oracle sample in the resolution window yet; call sample first"
    },
    {
      "code": 6036,
      "name": "badOutcome",
      "msg": "Outcome must be 0 (YES) or 1 (NO)"
    },
    {
      "code": 6037,
      "name": "badWorld",
      "msg": "World must be 0 (YES) or 1 (NO)"
    },
    {
      "code": 6038,
      "name": "losingWorld",
      "msg": "That world lost; it no longer exists"
    },
    {
      "code": 6039,
      "name": "realityWorldOnly",
      "msg": "Only world 0 exists in Reality"
    },
    {
      "code": 6040,
      "name": "badMarket",
      "msg": "Market index out of range"
    },
    {
      "code": 6041,
      "name": "zeroAmount",
      "msg": "Amount must be greater than zero"
    },
    {
      "code": 6042,
      "name": "insufficientBalance",
      "msg": "Not enough balance in this world"
    },
    {
      "code": 6043,
      "name": "insufficientMargin",
      "msg": "Not enough margin: equity would fall below the initial margin"
    },
    {
      "code": 6044,
      "name": "premiumCap",
      "msg": "The skew premium would exceed the cap; trade a smaller size"
    },
    {
      "code": 6045,
      "name": "slippageExceeded",
      "msg": "Fill price moved more than your slippage limit"
    },
    {
      "code": 6046,
      "name": "vaultGuard",
      "msg": "The world vault cannot cover open profits; only risk-reducing trades are allowed"
    },
    {
      "code": 6047,
      "name": "reduceOnly",
      "msg": "After resolution only risk-reducing trades are allowed; land first"
    },
    {
      "code": 6048,
      "name": "alreadyLanded",
      "msg": "This account has already landed"
    },
    {
      "code": 6049,
      "name": "notOwner",
      "msg": "This account is not owned by the signer"
    },
    {
      "code": 6050,
      "name": "notLiquidatable",
      "msg": "The account is healthy and cannot be liquidated"
    },
    {
      "code": 6051,
      "name": "selfLiquidation",
      "msg": "You cannot liquidate your own account"
    },
    {
      "code": 6052,
      "name": "badDirection",
      "msg": "Swap direction must be 0 (buy YES) or 1 (buy NO)"
    },
    {
      "code": 6053,
      "name": "minOutNotMet",
      "msg": "Output is below your minimum"
    },
    {
      "code": 6054,
      "name": "poolEmpty",
      "msg": "The pool has no liquidity"
    },
    {
      "code": 6055,
      "name": "poolMath",
      "msg": "Pool math did not converge"
    },
    {
      "code": 6056,
      "name": "swapTooLarge",
      "msg": "Swap is too large for the pool"
    },
    {
      "code": 6057,
      "name": "accountsNotLanded",
      "msg": "Some accounts in this event have not landed yet"
    },
    {
      "code": 6058,
      "name": "noRealityMarket",
      "msg": "Reality has no market for this asset"
    },
    {
      "code": 6059,
      "name": "nothingToClaim",
      "msg": "Nothing to claim"
    },
    {
      "code": 6060,
      "name": "insufficientShares",
      "msg": "Not enough shares"
    },
    {
      "code": 6061,
      "name": "overflow",
      "msg": "Math overflow"
    },
    {
      "code": 6062,
      "name": "wrongMint",
      "msg": "Token mint does not match the configured USDC mint"
    },
    {
      "code": 6063,
      "name": "wrongEscrow",
      "msg": "Wrong escrow account for this event"
    },
    {
      "code": 6064,
      "name": "wrongTokenProgram",
      "msg": "Wrong token program"
    },
    {
      "code": 6065,
      "name": "conservation",
      "msg": "Ledger conservation check failed"
    },
    {
      "code": 6066,
      "name": "notResolutionUpdate",
      "msg": "This price update is not the first one at or after resolve_ts (needs prev_publish_time < resolve_ts <= publish_time)"
    },
    {
      "code": 6067,
      "name": "resolverNotAllowed",
      "msg": "The resolver must be the admin, the keeper or the allowlisted resolver"
    },
    {
      "code": 6068,
      "name": "badSourceUrl",
      "msg": "Source URL must be empty or start with https://"
    },
    {
      "code": 6069,
      "name": "keeperLimits",
      "msg": "Keeper events must be oracle events near the money (threshold within 0.5%, p0 25-75%) and within the keeper limits"
    },
    {
      "code": 6070,
      "name": "creatorFundedEvent",
      "msg": "The vault cannot allocate to or reclaim from a creator-funded event"
    },
    {
      "code": 6071,
      "name": "bondLocked",
      "msg": "The bond is still in its dispute window"
    },
    {
      "code": 6072,
      "name": "disputeWindowOver",
      "msg": "The dispute window has passed"
    },
    {
      "code": 6073,
      "name": "lpLocked",
      "msg": "LP shares are locked for an hour after a deposit"
    },
    {
      "code": 6074,
      "name": "vaultBookEmpty",
      "msg": "The vault has no book value; deposits are paused"
    },
    {
      "code": 6075,
      "name": "landOwnerWindow",
      "msg": "Only the owner can land in the first 10 minutes after resolution"
    },
    {
      "code": 6076,
      "name": "priceTooUncertain",
      "msg": "The oracle price is too uncertain (confidence too wide) for a risk-increasing action"
    },
    {
      "code": 6077,
      "name": "notionalTooSmall",
      "msg": "Trade notional is below the $1 minimum"
    },
    {
      "code": 6078,
      "name": "accountNotEmpty",
      "msg": "The account still holds a balance or positions"
    },
    {
      "code": 6079,
      "name": "condAssetMarket",
      "msg": "A branch market cannot trade the asset an oracle event is conditioned on"
    },
    {
      "code": 6080,
      "name": "swapsClosed",
      "msg": "Swaps have stopped for this event"
    },
    {
      "code": 6081,
      "name": "liquidationCapped",
      "msg": "Nothing could be liquidated within the premium cap"
    },
    {
      "code": 6082,
      "name": "rentPayerMismatch",
      "msg": "The rent refund must go to the account's rent payer (pass it as remaining account 0)"
    },
    {
      "code": 6083,
      "name": "liquidationSameSlot",
      "msg": "This market had a trade in this slot; liquidate in a later slot"
    },
    {
      "code": 6084,
      "name": "worstPriceExceeded",
      "msg": "The fill is worse than your worst acceptable price"
    },
    {
      "code": 6085,
      "name": "fallbackTooEarly",
      "msg": "Without the canonical Pyth update, oracle events resolve from history only 300 s after resolve_ts"
    },
    {
      "code": 6086,
      "name": "vaultFreeFloor",
      "msg": "The vault must keep its free USDC floor after an allocation"
    },
    {
      "code": 6087,
      "name": "notRentPayer",
      "msg": "Only the account's rent payer can reclaim its rent"
    },
    {
      "code": 6088,
      "name": "tradeAfterLiquidation",
      "msg": "This market had a liquidation in this slot; trade in a later slot"
    },
    {
      "code": 6089,
      "name": "legacyTradeDisabled",
      "msg": "The legacy trade instruction is disabled; use trade_v2"
    },
    {
      "code": 6090,
      "name": "repriceTooFar",
      "msg": "The re-pricing moves the pool further than the per-call limit"
    },
    {
      "code": 6091,
      "name": "repriceNotAllowed",
      "msg": "The pool cannot be re-priced now (open, vault-funded events before the swap cut-off only)"
    },
    {
      "code": 6092,
      "name": "vaultNoShares",
      "msg": "The vault has no shares to donate to"
    },
    {
      "code": 6093,
      "name": "ownerUsdcMismatch",
      "msg": "The token account is not the owner's USDC account"
    },
    {
      "code": 6094,
      "name": "sweepNotAllowed",
      "msg": "The keeper may sweep only landed, resolved-event or long-idle accounts"
    },
    {
      "code": 6095,
      "name": "backstopNotReducing",
      "msg": "The unwind must shrink the vault backstop's position"
    },
    {
      "code": 6096,
      "name": "oracleAlreadyGrown",
      "msg": "The oracle already has the history extension"
    }
  ],
  "types": [
    {
      "name": "accountClosed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "eventId",
            "type": "u64"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "ts",
            "type": "i64"
          },
          {
            "name": "refundTo",
            "docs": [
              "v3 (appended): where the rent went."
            ],
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "accountOpened",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "eventId",
            "type": "u64"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "ts",
            "type": "i64"
          },
          {
            "name": "payer",
            "docs": [
              "v3 (appended): who paid the rent."
            ],
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "backstopUnwound",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "eventId",
            "type": "u64"
          },
          {
            "name": "world",
            "type": "u8"
          },
          {
            "name": "marketIdx",
            "type": "u8"
          },
          {
            "name": "sizeDelta",
            "type": "i64"
          },
          {
            "name": "backstopAfter",
            "docs": [
              "The backstop's implicit position after the unwind (skew − Σ size), asset 6dp."
            ],
            "type": "i64"
          },
          {
            "name": "postSkew",
            "type": "i64"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "bondClaimed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "eventId",
            "type": "u64"
          },
          {
            "name": "creator",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "bondSlashed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "eventId",
            "type": "u64"
          },
          {
            "name": "creator",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "config",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "version",
            "type": "u8"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "vaultUsdcBump",
            "type": "u8"
          },
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "keeper",
            "type": "pubkey"
          },
          {
            "name": "protocol",
            "docs": [
              "Collects the protocol share of fees."
            ],
            "type": "pubkey"
          },
          {
            "name": "usdcMint",
            "type": "pubkey"
          },
          {
            "name": "tokenProgram",
            "type": "pubkey"
          },
          {
            "name": "vaultUsdc",
            "type": "pubkey"
          },
          {
            "name": "takerFeeBps",
            "type": "u16"
          },
          {
            "name": "swapFeeBps",
            "type": "u16"
          },
          {
            "name": "landFeeBps",
            "type": "u16"
          },
          {
            "name": "feeVaultPct",
            "docs": [
              "Fee split in percent; must add up to 100."
            ],
            "type": "u8"
          },
          {
            "name": "feeProtocolPct",
            "type": "u8"
          },
          {
            "name": "feeCreatorPct",
            "type": "u8"
          },
          {
            "name": "imBps",
            "docs": [
              "Initial / maintenance margin for event worlds (1000 = 10x)."
            ],
            "type": "u16"
          },
          {
            "name": "mmBps",
            "type": "u16"
          },
          {
            "name": "imBpsReality",
            "docs": [
              "Initial / maintenance margin in Reality (500 = 20x)."
            ],
            "type": "u16"
          },
          {
            "name": "mmBpsReality",
            "type": "u16"
          },
          {
            "name": "liqPenaltyBps",
            "type": "u16"
          },
          {
            "name": "liqCallerPct",
            "docs": [
              "Share of the liquidation penalty paid to the caller, in percent."
            ],
            "type": "u8"
          },
          {
            "name": "maxPremiumBps",
            "type": "u16"
          },
          {
            "name": "maxStaleness",
            "type": "i64"
          },
          {
            "name": "bondUsdc",
            "type": "u64"
          },
          {
            "name": "maxAllocPublic",
            "docs": [
              "Largest vault allocation a non-admin event creator may request."
            ],
            "type": "u64"
          },
          {
            "name": "nextEventId",
            "type": "u64"
          },
          {
            "name": "allowManualOracle",
            "docs": [
              "Allows oracles with the manual source (post_price). Off on devnet."
            ],
            "type": "bool"
          },
          {
            "name": "paused",
            "type": "bool"
          },
          {
            "name": "maxStalenessRisk",
            "docs": [
              "Oracle age limit for risk-increasing actions (0 = DEFAULT_MAX_STALENESS_RISK).",
              "`max_staleness` is the looser limit for risk-reducing actions and liquidations."
            ],
            "type": "i64"
          },
          {
            "name": "maxConfBps",
            "docs": [
              "Largest conf/price in bps for risk-increasing actions (0 = DEFAULT_MAX_CONF_BPS)."
            ],
            "type": "u16"
          },
          {
            "name": "maxAllocKeeper",
            "docs": [
              "Largest vault allocation of a keeper event (0 = DEFAULT_MAX_ALLOC_KEEPER)."
            ],
            "type": "u64"
          },
          {
            "name": "resolverAllow",
            "docs": [
              "A resolver allowed for manual events besides the admin and the keeper (default = none)."
            ],
            "type": "pubkey"
          },
          {
            "name": "minFreeBps",
            "docs": [
              "v3: vault allocations must leave free_usdc >= min_free_bps of book value (0 = no floor)."
            ],
            "type": "u16"
          },
          {
            "name": "swapFeeRampPct",
            "docs": [
              "v3: the swap fee rises linearly over the pool's life by this percent of the base fee",
              "(fee = base·(1 + ramp_pct/100·elapsed/life)), capped at `swap_fee_max_bps` (0 = no ramp)."
            ],
            "type": "u16"
          },
          {
            "name": "swapFeeMaxBps",
            "type": "u16"
          },
          {
            "name": "swapCutoffMin",
            "docs": [
              "v3: oracle-event swaps stop at least this many seconds before resolve_ts (0 = SWAP_CUTOFF_MIN)."
            ],
            "type": "u16"
          },
          {
            "name": "legacyTradeOff",
            "docs": [
              "v4: the legacy `trade` instruction (slippage from the pre-trade mark) is refused; use `trade_v2`."
            ],
            "type": "bool"
          },
          {
            "name": "liqEmaSecs",
            "docs": [
              "v4: time constant (s) of the premium EMA that values positions for liquidation (0 = 600 s)."
            ],
            "type": "u16"
          },
          {
            "name": "repriceMaxBps",
            "docs": [
              "v4: largest probability move of one reprice_pool call, bps (0 = 1000)."
            ],
            "type": "u16"
          },
          {
            "name": "padding",
            "type": {
              "array": [
                "u8",
                1
              ]
            }
          }
        ]
      }
    },
    {
      "name": "configUpdated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "keeper",
            "type": "pubkey"
          },
          {
            "name": "protocol",
            "type": "pubkey"
          },
          {
            "name": "paused",
            "type": "bool"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "createEventArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "question",
            "type": "string"
          },
          {
            "name": "category",
            "type": "u8"
          },
          {
            "name": "sourceUrl",
            "type": "string"
          },
          {
            "name": "kind",
            "docs": [
              "0 oracle condition, 1 manual resolver."
            ],
            "type": "u8"
          },
          {
            "name": "condAsset",
            "type": "u8"
          },
          {
            "name": "condCmp",
            "type": "u8"
          },
          {
            "name": "condThreshold",
            "type": "u64"
          },
          {
            "name": "resolver",
            "type": "pubkey"
          },
          {
            "name": "closeTs",
            "type": "i64"
          },
          {
            "name": "resolveTs",
            "type": "i64"
          },
          {
            "name": "markets",
            "type": {
              "vec": {
                "defined": {
                  "name": "marketArgs"
                }
              }
            }
          },
          {
            "name": "alloc",
            "docs": [
              "Vault USDC allocated to the event (lands in both worlds)."
            ],
            "type": "u64"
          },
          {
            "name": "p0",
            "docs": [
              "Starting P(YES), 6dp (500_000 = 50%)."
            ],
            "type": "u32"
          },
          {
            "name": "l0",
            "docs": [
              "Starting pool liquidity L0 in USD 6dp."
            ],
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "createRealityArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "question",
            "type": "string"
          },
          {
            "name": "markets",
            "type": {
              "vec": {
                "defined": {
                  "name": "marketArgs"
                }
              }
            }
          },
          {
            "name": "alloc",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "event",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "version",
            "type": "u8"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "escrowBump",
            "type": "u8"
          },
          {
            "name": "id",
            "type": "u64"
          },
          {
            "name": "creator",
            "type": "pubkey"
          },
          {
            "name": "question",
            "type": {
              "array": [
                "u8",
                160
              ]
            }
          },
          {
            "name": "category",
            "type": "u8"
          },
          {
            "name": "sourceUrl",
            "type": {
              "array": [
                "u8",
                96
              ]
            }
          },
          {
            "name": "kind",
            "docs": [
              "0 oracle condition, 1 manual resolver, 2 Reality."
            ],
            "type": "u8"
          },
          {
            "name": "condAsset",
            "type": "u8"
          },
          {
            "name": "condCmp",
            "docs": [
              "0 = price ≥ threshold means YES, 1 = price < threshold means YES."
            ],
            "type": "u8"
          },
          {
            "name": "condThreshold",
            "type": "u64"
          },
          {
            "name": "resolver",
            "type": "pubkey"
          },
          {
            "name": "closeTs",
            "type": "i64"
          },
          {
            "name": "resolveTs",
            "type": "i64"
          },
          {
            "name": "createdTs",
            "type": "i64"
          },
          {
            "name": "resolvedTs",
            "type": "i64"
          },
          {
            "name": "resolvedPrice",
            "docs": [
              "Oracle price used for resolution (oracle events), else 0."
            ],
            "type": "u64"
          },
          {
            "name": "status",
            "docs": [
              "0 open, 1 resolved, 2 landed."
            ],
            "type": "u8"
          },
          {
            "name": "outcome",
            "docs": [
              "0 YES, 1 NO. Meaningful once resolved."
            ],
            "type": "u8"
          },
          {
            "name": "escrow",
            "type": "pubkey"
          },
          {
            "name": "totalSplit",
            "docs": [
              "Mirrors the escrow token balance."
            ],
            "type": "u64"
          },
          {
            "name": "bond",
            "type": "u64"
          },
          {
            "name": "vaultAlloc",
            "docs": [
              "Book cost of the vault's stake in this event."
            ],
            "type": "u64"
          },
          {
            "name": "nMarkets",
            "type": "u8"
          },
          {
            "name": "markets",
            "type": {
              "array": [
                {
                  "defined": {
                    "name": "market"
                  }
                },
                3
              ]
            }
          },
          {
            "name": "vaultBal",
            "type": {
              "array": [
                "i64",
                2
              ]
            }
          },
          {
            "name": "protocolBal",
            "type": {
              "array": [
                "i64",
                2
              ]
            }
          },
          {
            "name": "creatorBal",
            "type": {
              "array": [
                "i64",
                2
              ]
            }
          },
          {
            "name": "poolX",
            "docs": [
              "pm-AMM YES$ reserve."
            ],
            "type": "u64"
          },
          {
            "name": "poolY",
            "docs": [
              "pm-AMM NO$ reserve."
            ],
            "type": "u64"
          },
          {
            "name": "poolL0",
            "type": "f64"
          },
          {
            "name": "poolLLast",
            "docs": [
              "Liquidity after the last decay step."
            ],
            "type": "f64"
          },
          {
            "name": "poolT0",
            "type": "i64"
          },
          {
            "name": "poolVolume",
            "type": "u64"
          },
          {
            "name": "poolFeesYes",
            "type": "u64"
          },
          {
            "name": "poolFeesNo",
            "type": "u64"
          },
          {
            "name": "nAccounts",
            "type": "u32"
          },
          {
            "name": "nOpen",
            "docs": [
              "Accounts not yet landed."
            ],
            "type": "u32"
          },
          {
            "name": "feesTotal",
            "type": {
              "array": [
                "u64",
                2
              ]
            }
          },
          {
            "name": "trades",
            "type": "u64"
          },
          {
            "name": "creatorFunded",
            "docs": [
              "The creator, not the LP vault, funded the pool and the vault ledgers; land_vault pays them to creator_bal."
            ],
            "type": "bool"
          },
          {
            "name": "creatorAlloc",
            "docs": [
              "USDC the creator put in (creator-funded events)."
            ],
            "type": "u64"
          },
          {
            "name": "resVaultPnl",
            "docs": [
              "Expected vault pnl added to vault.pending_pnl at resolution, reversed at land_vault."
            ],
            "type": "i64"
          },
          {
            "name": "lastRiskSlot",
            "docs": [
              "Low 32 bits of the last slot with a trade per market (any world; v4: every trade, reductions too).",
              "Liquidations of a position in that market wait for a later slot, so a push and a liquidation can never",
              "share a slot or a transaction. (v3 stored u64s here; old values only ever compare unequal.)"
            ],
            "type": {
              "array": [
                "u32",
                3
              ]
            }
          },
          {
            "name": "emaPrem",
            "docs": [
              "v4: EMA of each market-world's premium (skew/skew_scale, EMA_SCALE fixed point) with time constant",
              "config.liq_ema_secs. Liquidation values positions on the skew curve at this time-weighted skew."
            ],
            "type": {
              "array": [
                {
                  "array": [
                    "i32",
                    3
                  ]
                },
                2
              ]
            }
          },
          {
            "name": "emaTs",
            "docs": [
              "v4: unix time of the last EMA update (0 = not started: the next touch seeds it from the live skew)."
            ],
            "type": "u32"
          },
          {
            "name": "padding",
            "type": {
              "array": [
                "u8",
                7
              ]
            }
          }
        ]
      }
    },
    {
      "name": "eventCreated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "eventId",
            "type": "u64"
          },
          {
            "name": "creator",
            "type": "pubkey"
          },
          {
            "name": "kind",
            "type": "u8"
          },
          {
            "name": "category",
            "type": "u8"
          },
          {
            "name": "closeTs",
            "type": "i64"
          },
          {
            "name": "resolveTs",
            "type": "i64"
          },
          {
            "name": "nMarkets",
            "type": "u8"
          },
          {
            "name": "assetIds",
            "type": {
              "array": [
                "u8",
                3
              ]
            }
          },
          {
            "name": "alloc",
            "type": "u64"
          },
          {
            "name": "bond",
            "type": "u64"
          },
          {
            "name": "poolX",
            "type": "u64"
          },
          {
            "name": "poolY",
            "type": "u64"
          },
          {
            "name": "poolL0",
            "type": "f64"
          },
          {
            "name": "pYes",
            "docs": [
              "P(YES), 6dp."
            ],
            "type": "u64"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "feesClaimed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "eventId",
            "type": "u64"
          },
          {
            "name": "claimant",
            "type": "pubkey"
          },
          {
            "name": "protocolAmount",
            "type": "u64"
          },
          {
            "name": "creatorAmount",
            "type": "u64"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "flagsArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "legacyTradeOff",
            "docs": [
              "Refuse the legacy `trade` instruction (set once every client uses trade_v2)."
            ],
            "type": "bool"
          },
          {
            "name": "liqEmaSecs",
            "docs": [
              "Time constant (s) of the liquidation mark's premium EMA (0 = 600 s; 60..=7200 otherwise)."
            ],
            "type": "u16"
          },
          {
            "name": "repriceMaxBps",
            "docs": [
              "Largest probability move of one reprice_pool call, bps (0 = 1000)."
            ],
            "type": "u16"
          }
        ]
      }
    },
    {
      "name": "flagsUpdated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "legacyTradeOff",
            "type": "bool"
          },
          {
            "name": "liqEmaSecs",
            "type": "u16"
          },
          {
            "name": "repriceMaxBps",
            "type": "u16"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "guardsArgs",
      "docs": [
        "Risk guards added in v2 (kept out of ParamsArgs so set_params keeps its signature)."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "maxStalenessRisk",
            "docs": [
              "Oracle age limit for risk-increasing actions, seconds (0 = 120 s default)."
            ],
            "type": "i64"
          },
          {
            "name": "maxConfBps",
            "docs": [
              "Largest conf/price for risk-increasing actions, bps (0 = 200 bps default)."
            ],
            "type": "u16"
          },
          {
            "name": "maxAllocKeeper",
            "docs": [
              "Largest vault allocation of a keeper event, USDC 6dp (0 = 60,000 USDC default)."
            ],
            "type": "u64"
          },
          {
            "name": "resolverAllow",
            "docs": [
              "Allowlisted manual resolver besides the admin and keeper (Pubkey::default() = none)."
            ],
            "type": "pubkey"
          },
          {
            "name": "minFreeBps",
            "docs": [
              "v3: free USDC floor for vault allocations, bps of book value (0 = none)."
            ],
            "type": "u16"
          },
          {
            "name": "swapFeeRampPct",
            "docs": [
              "v3: swap fee ramp over the pool's life, percent of the base fee (0 = flat), and its cap in bps."
            ],
            "type": "u16"
          },
          {
            "name": "swapFeeMaxBps",
            "type": "u16"
          },
          {
            "name": "swapCutoffMin",
            "docs": [
              "v3: shortest lead (seconds) between the oracle-event swap cut-off and resolve_ts (0 = 60 s)."
            ],
            "type": "u16"
          }
        ]
      }
    },
    {
      "name": "initConfigArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "keeper",
            "type": "pubkey"
          },
          {
            "name": "protocol",
            "type": "pubkey"
          },
          {
            "name": "bondUsdc",
            "type": "u64"
          },
          {
            "name": "maxAllocPublic",
            "type": "u64"
          },
          {
            "name": "allowManualOracle",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "landed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "eventId",
            "type": "u64"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "world",
            "type": "u8"
          },
          {
            "name": "balMoved",
            "type": "u64"
          },
          {
            "name": "fee",
            "type": "u64"
          },
          {
            "name": "positionsMoved",
            "type": "u8"
          },
          {
            "name": "sizes",
            "docs": [
              "Sizes moved per event market slot."
            ],
            "type": {
              "array": [
                "i64",
                3
              ]
            }
          },
          {
            "name": "entries",
            "type": {
              "array": [
                "u64",
                3
              ]
            }
          },
          {
            "name": "realizedOnNet",
            "type": "i64"
          },
          {
            "name": "realityBalAfter",
            "type": "i64"
          },
          {
            "name": "ts",
            "type": "i64"
          },
          {
            "name": "haircut",
            "docs": [
              "v3 (appended): profit the paying vault could not pay (netting in Reality, or cash settlement)."
            ],
            "type": "u64"
          },
          {
            "name": "dustSwept",
            "docs": [
              "v3: balance below LAND_DUST swept to the event vault instead of opening a Reality account."
            ],
            "type": "u64"
          },
          {
            "name": "settledN",
            "docs": [
              "v3: positions cash-settled at the oracle inside a creator-funded event, and their pnl."
            ],
            "type": "u8"
          },
          {
            "name": "settledPnl",
            "type": "i64"
          },
          {
            "name": "paidToOwner",
            "docs": [
              "v4: USDC paid straight to the owner's token account (no positions: no Reality account needed)."
            ],
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "liquidated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "eventId",
            "type": "u64"
          },
          {
            "name": "world",
            "type": "u8"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "liquidator",
            "type": "pubkey"
          },
          {
            "name": "equityBefore",
            "type": "i64"
          },
          {
            "name": "mmBefore",
            "type": "u64"
          },
          {
            "name": "notionalClosed",
            "type": "u64"
          },
          {
            "name": "realizedPnl",
            "type": "i64"
          },
          {
            "name": "penalty",
            "type": "u64"
          },
          {
            "name": "callerReward",
            "type": "u64"
          },
          {
            "name": "badDebt",
            "type": "u64"
          },
          {
            "name": "balAfter",
            "type": "i64"
          },
          {
            "name": "ts",
            "type": "i64"
          },
          {
            "name": "haircut",
            "docs": [
              "v3 (appended): profit the world vault could not pay."
            ],
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "lpPosition",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "version",
            "type": "u8"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "shares",
            "type": "u128"
          },
          {
            "name": "deposited",
            "type": "u64"
          },
          {
            "name": "withdrawn",
            "type": "u64"
          },
          {
            "name": "lastDepositTs",
            "type": "i64"
          },
          {
            "name": "padding",
            "type": {
              "array": [
                "u8",
                56
              ]
            }
          }
        ]
      }
    },
    {
      "name": "market",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "assetId",
            "type": "u8"
          },
          {
            "name": "skewScale",
            "docs": [
              "Skew (asset 6dp) at which the premium reaches 100%."
            ],
            "type": "u64"
          },
          {
            "name": "worlds",
            "type": {
              "array": [
                {
                  "defined": {
                    "name": "marketWorld"
                  }
                },
                2
              ]
            }
          }
        ]
      }
    },
    {
      "name": "marketArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "assetId",
            "type": "u8"
          },
          {
            "name": "skewScale",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "marketWorld",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "skew",
            "docs": [
              "Net trader position (Σ size), asset 6dp. Positive = traders net long."
            ],
            "type": "i64"
          },
          {
            "name": "oiLong",
            "type": "u64"
          },
          {
            "name": "oiShort",
            "type": "u64"
          },
          {
            "name": "volumeUsd",
            "type": "u64"
          },
          {
            "name": "entrySum",
            "docs": [
              "Σ size·entry over all trader positions (asset 6dp × USD 6dp)."
            ],
            "type": "i128"
          }
        ]
      }
    },
    {
      "name": "merged",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "eventId",
            "type": "u64"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "usdc",
            "type": "u64"
          },
          {
            "name": "bothWorlds",
            "type": "bool"
          },
          {
            "name": "balYes",
            "type": "i64"
          },
          {
            "name": "balNo",
            "type": "i64"
          },
          {
            "name": "totalSplit",
            "type": "u64"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "oracle",
      "docs": [
        "Zero-copy (the 128-sample history is too large to deserialize on the SBF stack).",
        "Field order keeps the C layout free of padding, so it decodes like Borsh off-chain."
      ],
      "serialization": "bytemuck",
      "repr": {
        "kind": "c"
      },
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "pythAccount",
            "type": "pubkey"
          },
          {
            "name": "feedId",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "symbol",
            "type": {
              "array": [
                "u8",
                8
              ]
            }
          },
          {
            "name": "price",
            "docs": [
              "Last price read, USD 6dp per whole asset unit."
            ],
            "type": "u64"
          },
          {
            "name": "conf",
            "type": "u64"
          },
          {
            "name": "publishTs",
            "type": "i64"
          },
          {
            "name": "histHead",
            "docs": [
              "Next ring-buffer slot to write."
            ],
            "type": "u16"
          },
          {
            "name": "histLen",
            "type": "u16"
          },
          {
            "name": "version",
            "type": "u8"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "assetId",
            "type": "u8"
          },
          {
            "name": "source",
            "docs": [
              "0 = Pyth PriceUpdateV2 account, 1 = manual (post_price)."
            ],
            "type": "u8"
          },
          {
            "name": "reserved",
            "type": {
              "array": [
                "u8",
                8
              ]
            }
          },
          {
            "name": "history",
            "type": {
              "array": [
                {
                  "defined": {
                    "name": "priceSample"
                  }
                },
                128
              ]
            }
          },
          {
            "name": "padding",
            "type": {
              "array": [
                "u8",
                64
              ]
            }
          }
        ]
      }
    },
    {
      "name": "oracleGrown",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "assetId",
            "type": "u8"
          },
          {
            "name": "size",
            "type": "u64"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "oracleUpdated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "assetId",
            "type": "u8"
          },
          {
            "name": "source",
            "type": "u8"
          },
          {
            "name": "pythAccount",
            "type": "pubkey"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "paramsArgs",
      "docs": [
        "The full parameter set. Read the config, change what you need, send it all back."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "keeper",
            "type": "pubkey"
          },
          {
            "name": "protocol",
            "type": "pubkey"
          },
          {
            "name": "takerFeeBps",
            "type": "u16"
          },
          {
            "name": "swapFeeBps",
            "type": "u16"
          },
          {
            "name": "landFeeBps",
            "type": "u16"
          },
          {
            "name": "feeVaultPct",
            "type": "u8"
          },
          {
            "name": "feeProtocolPct",
            "type": "u8"
          },
          {
            "name": "feeCreatorPct",
            "type": "u8"
          },
          {
            "name": "imBps",
            "type": "u16"
          },
          {
            "name": "mmBps",
            "type": "u16"
          },
          {
            "name": "imBpsReality",
            "type": "u16"
          },
          {
            "name": "mmBpsReality",
            "type": "u16"
          },
          {
            "name": "liqPenaltyBps",
            "type": "u16"
          },
          {
            "name": "liqCallerPct",
            "type": "u8"
          },
          {
            "name": "maxPremiumBps",
            "type": "u16"
          },
          {
            "name": "maxStaleness",
            "type": "i64"
          },
          {
            "name": "bondUsdc",
            "type": "u64"
          },
          {
            "name": "maxAllocPublic",
            "type": "u64"
          },
          {
            "name": "allowManualOracle",
            "type": "bool"
          },
          {
            "name": "paused",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "poolRepriced",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "eventId",
            "type": "u64"
          },
          {
            "name": "pBefore",
            "docs": [
              "P(YES) before and after, 6dp."
            ],
            "type": "u64"
          },
          {
            "name": "pAfter",
            "type": "u64"
          },
          {
            "name": "poolX",
            "type": "u64"
          },
          {
            "name": "poolY",
            "type": "u64"
          },
          {
            "name": "poolL",
            "type": "f64"
          },
          {
            "name": "vaultDeltaYes",
            "docs": [
              "Change of the vault ledger in each world (reserve moved out of the pool is positive)."
            ],
            "type": "i64"
          },
          {
            "name": "vaultDeltaNo",
            "type": "i64"
          },
          {
            "name": "releasedYes",
            "type": "u64"
          },
          {
            "name": "releasedNo",
            "type": "u64"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "pos",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "size",
            "docs": [
              "Signed size, asset 6dp. Positive = long."
            ],
            "type": "i64"
          },
          {
            "name": "entry",
            "docs": [
              "Entry price, USD 6dp."
            ],
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "pricePosted",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "assetId",
            "type": "u8"
          },
          {
            "name": "price",
            "type": "u64"
          },
          {
            "name": "conf",
            "type": "u64"
          },
          {
            "name": "publishTs",
            "type": "i64"
          },
          {
            "name": "sampled",
            "docs": [
              "True if the sample went into the history ring."
            ],
            "type": "bool"
          },
          {
            "name": "source",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "priceSample",
      "serialization": "bytemuck",
      "repr": {
        "kind": "c"
      },
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "ts",
            "type": "i64"
          },
          {
            "name": "price",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "resolved",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "eventId",
            "type": "u64"
          },
          {
            "name": "outcome",
            "type": "u8"
          },
          {
            "name": "kind",
            "type": "u8"
          },
          {
            "name": "resolvedPrice",
            "type": "u64"
          },
          {
            "name": "sampleTs",
            "type": "i64"
          },
          {
            "name": "poolToVault",
            "type": "u64"
          },
          {
            "name": "by",
            "type": "pubkey"
          },
          {
            "name": "ts",
            "type": "i64"
          },
          {
            "name": "path",
            "docs": [
              "v4: 0 canonical PriceUpdateV2 account, 1 canonical stored sample, 2 history fallback, 3 manual."
            ],
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "split",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "eventId",
            "type": "u64"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "usdc",
            "type": "u64"
          },
          {
            "name": "bothWorlds",
            "docs": [
              "True on an open event (both worlds); false on a resolved event or Reality (winning world only)."
            ],
            "type": "bool"
          },
          {
            "name": "balYes",
            "type": "i64"
          },
          {
            "name": "balNo",
            "type": "i64"
          },
          {
            "name": "totalSplit",
            "type": "u64"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "swapQuote",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "amountOut",
            "type": "u64"
          },
          {
            "name": "fee",
            "type": "u64"
          },
          {
            "name": "pYesAfter",
            "docs": [
              "P(YES) after the swap, 6dp."
            ],
            "type": "u64"
          },
          {
            "name": "poolXAfter",
            "type": "u64"
          },
          {
            "name": "poolYAfter",
            "type": "u64"
          },
          {
            "name": "poolL",
            "type": "f64"
          }
        ]
      }
    },
    {
      "name": "swapped",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "eventId",
            "type": "u64"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "dir",
            "docs": [
              "0 = bought YES$ with NO$, 1 = bought NO$ with YES$."
            ],
            "type": "u8"
          },
          {
            "name": "amountIn",
            "type": "u64"
          },
          {
            "name": "fee",
            "type": "u64"
          },
          {
            "name": "amountOut",
            "type": "u64"
          },
          {
            "name": "poolX",
            "type": "u64"
          },
          {
            "name": "poolY",
            "type": "u64"
          },
          {
            "name": "poolL",
            "docs": [
              "Liquidity after decay."
            ],
            "type": "f64"
          },
          {
            "name": "pYes",
            "docs": [
              "P(YES) after the swap, 6dp."
            ],
            "type": "u64"
          },
          {
            "name": "releasedYes",
            "docs": [
              "Reserves released to the vault by time decay before this swap."
            ],
            "type": "u64"
          },
          {
            "name": "releasedNo",
            "type": "u64"
          },
          {
            "name": "balYes",
            "type": "i64"
          },
          {
            "name": "balNo",
            "type": "i64"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "traded",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "eventId",
            "type": "u64"
          },
          {
            "name": "world",
            "type": "u8"
          },
          {
            "name": "marketIdx",
            "type": "u8"
          },
          {
            "name": "assetId",
            "type": "u8"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "sizeDelta",
            "type": "i64"
          },
          {
            "name": "oraclePrice",
            "type": "u64"
          },
          {
            "name": "fillPrice",
            "type": "u64"
          },
          {
            "name": "notional",
            "type": "u64"
          },
          {
            "name": "fee",
            "type": "u64"
          },
          {
            "name": "realizedPnl",
            "type": "i64"
          },
          {
            "name": "haircut",
            "docs": [
              "Profit not paid because the world vault ran dry."
            ],
            "type": "u64"
          },
          {
            "name": "newSize",
            "type": "i64"
          },
          {
            "name": "newEntry",
            "type": "u64"
          },
          {
            "name": "balAfter",
            "type": "i64"
          },
          {
            "name": "postSkew",
            "type": "i64"
          },
          {
            "name": "postPremium",
            "docs": [
              "Post-trade premium skew/skew_scale, 6dp (10_000 = 1%)."
            ],
            "type": "i64"
          },
          {
            "name": "postMark",
            "type": "u64"
          },
          {
            "name": "oiLong",
            "type": "u64"
          },
          {
            "name": "oiShort",
            "type": "u64"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "vault",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "version",
            "type": "u8"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "totalShares",
            "type": "u128"
          },
          {
            "name": "freeUsdc",
            "docs": [
              "USDC in vault_usdc not allocated to events (bonds excluded)."
            ],
            "type": "u64"
          },
          {
            "name": "allocated",
            "docs": [
              "Book value of the vault's ledgers in all events."
            ],
            "type": "u64"
          },
          {
            "name": "bondsHeld",
            "docs": [
              "Event bonds held in vault_usdc, owed back to creators."
            ],
            "type": "u64"
          },
          {
            "name": "feesEarnedYes",
            "type": "u64"
          },
          {
            "name": "feesEarnedNo",
            "type": "u64"
          },
          {
            "name": "pnlRealized",
            "type": "i64"
          },
          {
            "name": "totalDeposited",
            "type": "u64"
          },
          {
            "name": "totalWithdrawn",
            "type": "u64"
          },
          {
            "name": "pendingPnl",
            "docs": [
              "Expected vault pnl of events that resolved but have not run land_vault yet (part of book value)."
            ],
            "type": "i64"
          },
          {
            "name": "donated",
            "docs": [
              "v4: USDC added with vault_donate (no shares minted), e.g. house profits returned to LPs."
            ],
            "type": "u64"
          },
          {
            "name": "padding",
            "type": {
              "array": [
                "u8",
                48
              ]
            }
          }
        ]
      }
    },
    {
      "name": "vaultAllocated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "eventId",
            "type": "u64"
          },
          {
            "name": "amount",
            "docs": [
              "Positive = vault to event, negative = event back to vault."
            ],
            "type": "i64"
          },
          {
            "name": "vaultBalYes",
            "type": "i64"
          },
          {
            "name": "vaultBalNo",
            "type": "i64"
          },
          {
            "name": "freeUsdc",
            "type": "u64"
          },
          {
            "name": "allocated",
            "type": "u64"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "vaultDeposited",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "usdc",
            "type": "u64"
          },
          {
            "name": "shares",
            "type": "u128"
          },
          {
            "name": "totalShares",
            "type": "u128"
          },
          {
            "name": "bookValue",
            "type": "u64"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "vaultDonated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "donor",
            "type": "pubkey"
          },
          {
            "name": "usdc",
            "type": "u64"
          },
          {
            "name": "donatedTotal",
            "type": "u64"
          },
          {
            "name": "totalShares",
            "type": "u128"
          },
          {
            "name": "bookValue",
            "type": "u64"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "vaultLanded",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "eventId",
            "type": "u64"
          },
          {
            "name": "world",
            "type": "u8"
          },
          {
            "name": "usdcMoved",
            "type": "u64"
          },
          {
            "name": "vaultCredit",
            "type": "u64"
          },
          {
            "name": "protocolCredit",
            "type": "u64"
          },
          {
            "name": "creatorKept",
            "type": "u64"
          },
          {
            "name": "vaultPnl",
            "type": "i64"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "vaultWithdrawn",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "usdc",
            "type": "u64"
          },
          {
            "name": "shares",
            "type": "u128"
          },
          {
            "name": "totalShares",
            "type": "u128"
          },
          {
            "name": "bookValue",
            "type": "u64"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "worldAccount",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "version",
            "type": "u8"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "eventId",
            "type": "u64"
          },
          {
            "name": "bal",
            "docs": [
              "Conditional dollars per world (YES$, NO$), 6dp. Negative only as uncollectable bad debt."
            ],
            "type": {
              "array": [
                "i64",
                2
              ]
            }
          },
          {
            "name": "pos",
            "docs": [
              "Positions [world][market]."
            ],
            "type": {
              "array": [
                {
                  "array": [
                    {
                      "defined": {
                        "name": "pos"
                      }
                    },
                    3
                  ]
                },
                2
              ]
            }
          },
          {
            "name": "landed",
            "type": "bool"
          },
          {
            "name": "realizedPnl",
            "type": {
              "array": [
                "i64",
                2
              ]
            }
          },
          {
            "name": "feesPaid",
            "type": "u64"
          },
          {
            "name": "createdTs",
            "type": "i64"
          },
          {
            "name": "idle",
            "docs": [
              "Never funded: not counted in event.n_open, so it never blocks land_vault."
            ],
            "type": "bool"
          },
          {
            "name": "rentPayer",
            "docs": [
              "v3: who paid the account's rent (open_account_v2 payer, or the land cranker for a Reality account).",
              "close_account refunds the rent to it. Pubkey::default() (accounts opened before v3) means the owner."
            ],
            "type": "pubkey"
          },
          {
            "name": "padding",
            "type": {
              "array": [
                "u8",
                31
              ]
            }
          }
        ]
      }
    }
  ]
};
