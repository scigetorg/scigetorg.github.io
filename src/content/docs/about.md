---
title: About SCIGET
description: SCIGET (incorporating Neurodesk) is a non-commercial, open-source research infrastructure providing portable, version-preserved scientific software environments since 2020.
---

## The missing execution layer of open science

Open research data and open-access publications achieve their full value only when researchers can run the software environments needed to inspect, verify, and extend analyses. Across computational disciplines, software decay, complex installation barriers, operating-system incompatibilities, and unequal institutional IT resources routinely prevent shared datasets from being reused.

**SCIGET (incorporating [Neurodesk](https://neurodesk.org))** provides that missing open execution layer. Complementing community-sustained open infrastructures—such as data repositories ([Dataverse](https://dataverse.org/), [Dryad](https://datadryad.org/)) and source-code archives ([Software Heritage](https://www.softwareheritage.org/))—alongside compatible domain repositories and platforms ([OpenNeuro](https://openneuro.org/), [DANDI Archive](https://dandiarchive.org/), [Zenodo](https://zenodo.org/), the Australian Imaging Service, and [Aperture Neuro](https://apertureneuro.org/)), SCIGET makes curated, version-preserved scientific software runnable in a web browser, on personal laptops, or on institutional HPC clusters and research clouds.

### Multi-domain execution in practice

- **Neuroimaging (OpenNeuro → Jupyter):** Run BIDS-compliant datasets directly inside executable [PyBIDS notebook workflows](https://neurodesk.org/edu/examples/workflows/pybids/) with version-pinned neuroimaging tools.
- **Microscopy (DANDI → browser):** Explore and visualise large OME-Zarr microscopy datasets in the browser using [ZARRo](https://microscopyapps.sciget.org/zarro/) with zero local installation.
- **Health informatics (OMOP → browser):** Generate and work with synthetic clinical datasets for teaching and prototyping using the browser-based [OMOP synthetic data generator](https://omopapps.sciget.org/omop-synthetic-gen/).

## How SCIGET works

Leveraging containerisation, [CernVM-FS (CVMFS)](https://cernvm.cern.ch/fs/), [EESSI](https://eessi.io), and unprivileged desktop execution (TinyRange), SCIGET distributes version-pinned scientific applications and portable virtual desktops that can be co-located with open research data.

![SCIGET overview](/docs/about/image.png)
> Developing a scientific community-oriented software distribution system

At the core is a community-engaged build pipeline where scientific applications and reference datasets are proposed, packaged, audited (automated dependency auditing is active; automated container vulnerability scanning is being rolled out under ARDC Phase 1), assigned persistent metadata (including Zenodo Container DOIs covering ~99% of container builds), and published to container registries and global CVMFS mirrors. Applications are accessible via:

- **Zero-install browser access:** Client-side [SCIGET Webapps](https://webapps.sciget.org/) and hosted [Sciget Play](/get-started/play/) JupyterLab and virtual desktop sessions.
- **Personal computers:** The cross-platform [Sciget App](/get-started/scigetapp/) (Windows, macOS, Linux) running on Docker, Podman, or unprivileged TinyRange VMs.
- **Institutional HPC and cloud:** Apptainer/Singularity, Lmod environment modules, CVMFS/EESSI on HPC clusters, and Kubernetes on research or commercial clouds.

<div class="diagram-card">
	<img src="/docs/about/submission-flow.svg" alt="Submission flow" />
</div>

In collaboration with the Australian National Imaging Facility (NIF) and data-repository partners, SCIGET is integrated into the Australian Imaging Service (AIS) and operates alongside federated public clouds across Australia, Europe, and North America.

## History and lineage

SCIGET and [Neurodesk](https://neurodesk.org) are one continuous, shared open-source infrastructure hosted at **The University of Queensland (UQ)**—established in **2020** as Neurodesk, operating continuous production Neurodesktop releases since **September 2021** ([release history](https://neurodesk.org/overview/release-history/)), and expanding into a multi-domain platform under **SCIGET** in **2025–2026**.

| Period | Milestone |
| --- | --- |
| **June 2020** | Founded at the [OHBM Brainhack 2020](https://github.com/ohbm/hackathon2020/issues/177) (initially as *Virtual Neuro Machine*, soon renamed **Neurodesk**) at The University of Queensland; core container recipe repository (`neurodesk/neurocontainers`) created. |
| **September 2021** | First continuous operational Neurodesktop release (`2021-09-16`; 48 documented releases through December 2026 on [neurodesk.org/overview/release-history/](https://neurodesk.org/overview/release-history/)); global CVMFS distribution network (`neurodesk.ardc.edu.au`) launched; ARDC AEDAPT platform support begins. |
| **2022–2023** | Federated CVMFS Stratum 1 mirrors and Play servers established with EGI Federation/CESNET-MCC (Europe), NSF Jetstream2 (US), and ARDC Nectar (Australia). Cross-platform desktop app launched (`v0.1.0`, April 2023). Awarded the **2023 UQ Research Culture Award** for Reproducibility & Open Research Practices. |
| **2024** | Foundational platform paper published in [*Nature Methods*](https://doi.org/10.1038/s41592-023-02145-x) (Renton et al., 2024). Awarded Wellcome Trust / Chan Zuckerberg Initiative / Kavli Foundation EOSS Cycle 6 (`313306/Z/24/Z`) to support global open-source maintenance and scaling. |
| **2025** | Winner of the **2025 Australian National iAward (Technology Platform)**. Two Neurodesk platform papers published in *Aperture Neuro* on open data accessibility and executable research artefacts. Multi-domain browser Webapps and initial SCIGET multi-domain architecture launched on the same shared infrastructure. |
| **2026** | ARDC Phase 1 (*Developing a National AI Virtual Research Environment Infrastructure for Healthcare Analytics – Phase 1*, Jan 2026–Mar 2028, with Intersect Australia) supports multi-domain expansion across microscopy, genomics, health informatics (OMOP), musculoskeletal, dermatology, dental, preclinical, data science, and ecology, plus EESSI integration and Zenodo Container DOIs (~99% of builds). Third Neurodesk platform paper published in *Aperture Neuro* (NeurodeskEDU). Desktop client evolves seamlessly from Neurodesk App into **Sciget App** (`v2.2.0` Oct 2026; latest stable `v2.2.1` Dec 2026 in `scigetorg/neurodesk-app`). EOSS Cycle 6 concludes September 2026. |

### Shared operational foundation

Neurodesk remains the flagship neuroimaging community portal built on the shared SCIGET / Neurodesk infrastructure:

- **Shared UQ core team & legal host:** Operated by the same multi-person University of Queensland and partner team ([Governance](/governance/)).
- **Shared global distribution:** Served via the same `neurodesk.ardc.edu.au` CVMFS Stratum 1 mirror network alongside EESSI.
- **Shared recipe & metadata pipeline:** Community container recipes, automated builds, licence consistency checks, and Zenodo Container DOI publishing power all domain catalogues.
- **Shared desktop client & charitable fund:** Sciget App (`scigetorg/neurodesk-app`) carries the complete Neurodesk App release history since 2023, and individual charitable gifts flow through UQ's shared Neurodesk fund ([Sponsor & Donate](/sponsor/)).

## Governance, sustainability, and acknowledgements

- Review current decision-making, legal hosting, core team, and licensing clarity on [Governance](/governance/).
- Inspect our candid [POSI v2.0 Self-Assessment](/posi/) against the Principles of Open Scholarly Infrastructure.
- Explore usage, CVMFS, and uptime dashboards on [Metrics](/metrics/).
- Read full grant timelines, federated cloud partners, and our cultural and land acknowledgement on [Acknowledgements](/acknowledgements/), or learn about institutional and community support on [Sponsor & Donate](/sponsor/).
