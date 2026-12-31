import type { WaveCContract } from './contracts';
export const PUBLIC_WAVE_C = [
  {
    "id": "public.overview.how-it-works",
    "surface": "PUBLIC",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "3baa3beca65e0ce2634d3358abdc1c3b4b910c8178202ffb9329806401be96b5",
    "signature": "leYN5UbMjoamGudKaWxQ9JDEelVP6pjxSD16oaA9VjXv+nN9ssrG5ZMH+T/zaHlQ+bX71fzw4RUzEp8htSZNCw=="
  },
  {
    "id": "public.overview.roles",
    "surface": "PUBLIC",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "122e3fbfa722175fc5be05d868e6ac9231b4fd9bdb2cab72f03f64963bf03216",
    "signature": "M3RBxwSruRdxBT1r95uC32cRodYhPW3+z/6skltQIu1/G63IspHLqQVxr4VHIvnJB6G+r9mXH/oqACk2oexaBg=="
  },
  {
    "id": "public.hotels.qr-gate",
    "surface": "PUBLIC",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "7c67239a1bc5a3dbe202baf4be62ded5f47146ac159ed2aa73e8d0f0f68e4373",
    "signature": "wVowL29UDnrUiEeOFnwmgAlnCjsP0UXJ18LidOBUtZrWFGUxiMmYhXx9osg7FQpv05tdt2byDoCUt8sb2MegAA=="
  },
  {
    "id": "public.hotels.reconciliation",
    "surface": "PUBLIC",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "64451b8f060a3bac21ecabc00bdda094ab7972c856b857b0737f483ffff133a5",
    "signature": "rKX6PtIrZ6Gr8/eteb2kaI25lwOF3jgu5qBqgWIhbqsl1ksxb7lBkTXop/TeSVE8fcm5nc3d9/8mToo2ITGBDQ=="
  },
  {
    "id": "public.hotels.chains",
    "surface": "PUBLIC",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "c054e221bc22ed5ffa65d1ff384286aef17d1e308fc0ceb9dc6d31d0ea3f0b1a",
    "signature": "3FVX9eAfLvsbDH6wBgph6KZwIi1CP1g+xXMsSt+kmiqO5sU6qSsEJiMPltA5YmPZP9vTVK/kj9OHkgmJE5ieAQ=="
  },
  {
    "id": "public.agencies.csv",
    "surface": "PUBLIC",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "114e05f5e6024873f926a1ac5ad45b3114cff471f2bdd71307586f558544131e",
    "signature": "dipq5VMK0Gp6rG79WJTBVq9wJ7VIrhP2SVVdvuKfQtQOnOReR2AGCTSVP10tPyb6RqQ6GenuyY3btH6IbzwCAg=="
  },
  {
    "id": "public.agencies.replacements",
    "surface": "PUBLIC",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "18016d9def3ea712279cf02b122dcdebcc6ce6e076439935ba6a6d6d72178b3a",
    "signature": "6mFrHALFb/WUNP6vEwXV19YFP27NeSi1NKA+XKB+/4HppRg3aLtwyuNnZxEi07ZSXp+ns31Dwn+NLiw9LJhUBA=="
  },
  {
    "id": "public.agencies.settlements",
    "surface": "PUBLIC",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "41c00177d97854e792859b6238c9590bd7cb9c282866c8fc94bd1ac3a0438348",
    "signature": "SaURUV2GQzsIiKTihk1PCqO+BFto0jJb5BUFJg7DVCXiRN2rKbWDVk7lda8IuoVYCQknoZMN1T6nJVUVH/VsDg=="
  },
  {
    "id": "public.agencies.apply",
    "surface": "PUBLIC",
    "shell": "intake",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "orgLabel",
        "kind": "text",
        "label": "orgLabel",
        "mobile": "primary"
      },
      {
        "key": "cityCode",
        "kind": "text",
        "label": "city",
        "mobile": "detail"
      },
      {
        "key": "taxRefMasked",
        "kind": "text",
        "label": "maskedTax",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/public/agencies/apply"
  },
  {
    "id": "public.workers.overview",
    "surface": "PUBLIC",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "46e1a833a902bed75c51ef5c247fc0a30dde82aeaf6be3e4a67d9a91d83888fb",
    "signature": "N9FKhiKqVld9yALNI/OMUKlFbi5j5QV2ox03tvgBcEoBWS+h6q+alZhA1mR95hhdpjrJHtWXAi4VdEwsEv/nDQ=="
  },
  {
    "id": "public.workers.safety",
    "surface": "PUBLIC",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "fb9c1950789c8192154dcdffe3d079289d785e69543ce26eb01be5cabaa6a031",
    "signature": "m4PxShwbwfIKmg5fJKIagVwFWEXRgannAx9NMCwrJFLAZz8XeklcZ8+T1qm35pyixUTKYC8R7HcTb99LtPq8AA=="
  },
  {
    "id": "public.workers.appeals",
    "surface": "PUBLIC",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "7f51cebb62a723909b78553529d0ac79ad1b1d35a347658f3450870c3bfce266",
    "signature": "2zZX8XRBofvok4x0arbdc/D8LWI/OYI5LF8P11Bo188MtNOaf8zuivuDBnNI55EVPI2cR7mGcDgOCt/nY3QICA=="
  },
  {
    "id": "public.workers.privacy",
    "surface": "PUBLIC",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "d858a8ab3942893dac201a132b2c0497324258da4aa0592fca9677f3a5f91f5c",
    "signature": "YXAY+ALmjRhHYTqZ4C3pTXHCE8/NxyjIm/Ho8GS+R03JPiS1QPLhwvLyfzKKvDQBzQi1+xB5b/WoeVwNDj2tCA=="
  },
  {
    "id": "public.workers.guides",
    "surface": "PUBLIC",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "4354b97f34e5e71045f0ee7d81e890f5f2dfbe47567eb7480c31de47680616b2",
    "signature": "nMjvU34pzHQkU8UJ0NmzQH9EHUoHHRUmkrNZ1qjYffjrviOnpTogHeUVcqRSq2lunDD4XdrAIpxSafOeTsiFCQ=="
  },
  {
    "id": "public.security.dpdp",
    "surface": "PUBLIC",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "babf14b8a8ea898288cc8869a52ba44ce2226728c7718d12f9780f3e0c724578",
    "signature": "SfWxIMaShgrCYWuDlRCrEpiMBKYpSCJ8ByFwYEZJJleKlwieLw1PfUH8d4adAP27Ob6a31UxRyvsQRj5XXqBBw=="
  },
  {
    "id": "public.security.disclosures",
    "surface": "PUBLIC",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "6d2f19d1adef4cca514af388b9e5ef6f386d608cdc1297f4c6c09dc5bce43d81",
    "signature": "QcJzJuUuRNEGwt3ksklOP5YpSGCIuE7WVdETH8U9SvI4SgnntkVR3m5QgHEKypHN7RQNHNamGVoF52wW42rVCA=="
  },
  {
    "id": "public.security.terms",
    "surface": "PUBLIC",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "03e96d2b69e9dd34b091fe788f64166ac0b03e914496498f36e375d5ee98760c",
    "signature": "1grh+gRyZjKQmKqNCg1wIOMaBoaQW6xkEUwE9F6SuG0iZ2aXnGki8dO6ASosB932ER/gQNtvWuBPjGIcMUhvDw=="
  },
  {
    "id": "public.pricing.gst",
    "surface": "PUBLIC",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "303e688168556a1b2f9fd466db773dd5e8202390a95828f3c9e1b668c0c9bed5",
    "signature": "id+Ti0RvWEtGje3hN5UoWykK8xTpmzhoVjCLNxRSI5Qq5QM6uvK2hjaSb2yUy3XDYfvlIkADwoLCKrFnT4OKAQ=="
  },
  {
    "id": "public.pricing.enterprise",
    "surface": "PUBLIC",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "573154524c28d2158cbe3d3f52ec72d629d8507b018d7dbe2b59f5f81f5ee6ff",
    "signature": "Dz+eT8cP09eDhdSHphbG+IRe71//XnVg8zRBR/4yi5s0CMspvS9+2tGpryhtXT66CVjQGmVC2I59uQ9ZBLIwCw=="
  },
  {
    "id": "public.pricing.faq",
    "surface": "PUBLIC",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "ee56e0975319e769da8cb141eed729fe7c4e3eb877ac52f491b4d9b1ffd756ec",
    "signature": "z0R1qg6UO17f/Xjx1T5sAbOJV5fFiJF+baEkb06TrPBwiwU0dpYGHDC3Ar4dYaOUlfLYlMecHmJfyhXsUjliAA=="
  },
  {
    "id": "public.access.sign-in",
    "surface": "PUBLIC",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "86bd3e4e710ea02887a9f2b8cf0c5c956891ac42acaf2f4f0cb0634e7b57e864",
    "signature": "q33Stel4+QuwZuCMJOwYZDhNO9RP8QbioJydwXnnLb0IAYBLOGG0kmNrAxVn3nDBTkFtBMGaDKTXF62qDVU6Aw=="
  },
  {
    "id": "public.access.invite",
    "surface": "PUBLIC",
    "shell": "intake",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "inviteCode",
        "kind": "text",
        "label": "inviteCode",
        "mobile": "primary"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/public/access/invite"
  },
  {
    "id": "public.access.status",
    "surface": "PUBLIC",
    "shell": "metric",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "status_band",
        "kind": "band",
        "label": "band",
        "mobile": "primary"
      },
      {
        "key": "asOf",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/public/access/status"
  }
] as const satisfies readonly WaveCContract[];
