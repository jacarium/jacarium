"""Log viewer / report parsing routes (sosreport & mustgather tabs)."""
import os
import importlib

from flask import Blueprint, render_template, request, jsonify, session

from client_errors import client_error

log_viewer = Blueprint('log_viewer', __name__)

parsed_cache = {}

PARSERS = {
    'sosreport': {
        'system': {
            'module': 'parsers.sosreport.system',
            'icon': 'fas fa-desktop',
            'label': 'System',
            'sub_tabs': {
                'processes': {
                    'module': 'parsers.sosreport.processes',
                    'icon': 'fas fa-list-check',
                    'label': 'Processes'
                },
                'open_files': {
                    'module': 'parsers.sosreport.open_files',
                    'icon': 'fas fa-folder-tree',
                    'label': 'Open Files'
                },
                'pci_devices': {
                    'module': 'parsers.sosreport.pci_devices',
                    'icon': 'fas fa-microchip',
                    'label': 'PCI Devices'
                },
                'dmidecode': {
                    'module': 'parsers.sosreport.dmidecode',
                    'icon': 'fas fa-server',
                    'label': 'System Information'
                },
                'sched_debug': {
                    'module': 'parsers.sosreport.sched_debug',
                    'icon': 'fas fa-gauge-high',
                    'label': 'Scheduler Debug'
                },
                'services': {
                    'module': 'parsers.sosreport.services',
                    'icon': 'fas fa-gears',
                    'label': 'Services'
                },
                # every scheduled job (cron, anacron, at, systemd timers), a row each with everything known about it: a
                # plain list (parsers/sosreport/scheduled_jobs.py); Security > Scheduled Jobs judges the same jobs
                'scheduled_jobs': {
                    'module': 'parsers.sosreport.scheduled_jobs',
                    'icon': 'fas fa-calendar-days',
                    'label': 'Scheduled Jobs'
                },
                # what was installed, upgraded or removed, and when: dnf / yum history, the rpm log, installed-rpms
                # (parsers/sosreport/packages.py)
                'packages': {
                    'module': 'parsers.sosreport.packages',
                    'icon': 'fas fa-cubes',
                    'label': 'Package Changes'
                },
                # every command the logs recorded - sudo, su, pkexec, cron, audit records, transient units - with who
                # ran it, as whom and when; secrets masked (parsers/sosreport/commands.py)
                'commands': {
                    'module': 'parsers.sosreport.commands',
                    'icon': 'fas fa-terminal',
                    'label': 'Command Line'
                },
                # registration, the pinned release, the repositories, Insights (parsers/sosreport/subscription.py)
                'subscription': {
                    'module': 'parsers.sosreport.subscription',
                    'icon': 'fas fa-certificate',
                    'label': 'Subscription & Repos'
                },
                'cstates': {
                    'module': 'parsers.sosreport.cstates',
                    'icon': 'fas fa-power-off',
                    'label': 'C States'
                },
            }
        },
        'openstack': {
            'module': 'parsers.sosreport.openstack',
            'icon': 'fas fa-cloud',
            'label': 'OpenStack',
            'sub_tabs': {
                'openstack_dpdk': {
                    'module': 'parsers.sosreport.openstack_dpdk',
                    'icon': 'fas fa-server',
                    'label': 'DPDK'
                },
                'haproxy': {
                    'module': 'parsers.sosreport.haproxy',
                    'icon': 'fas fa-scale-balanced',
                    'label': 'HAProxy'
                },
                'pacemaker': {
                    'module': 'parsers.sosreport.pacemaker',
                    'icon': 'fas fa-heart-pulse',
                    'label': 'Pacemaker'
                },
            },
        },
        'disk': {
            'module': 'parsers.sosreport.disk',
            'icon': 'fas fa-hard-drive',
            'label': 'Disk',
            'sub_tabs': {
                'disk_lvm': {
                    'module': 'parsers.sosreport.disk_lvm',
                    'icon': 'fas fa-layer-group',
                    'label': 'Logical Volume Management'
                },
                'disk_usage': {
                    'module': 'parsers.sosreport.disk_usage',
                    'icon': 'fas fa-folder-open',
                    'label': 'Disk Usage'
                },
                # the multipath maps and the state of every path (parsers/sosreport/disk_multipath.py)
                'disk_multipath': {
                    'module': 'parsers.sosreport.disk_multipath',
                    'icon': 'fas fa-route',
                    'label': 'Multipath'
                },
            }
        },
        'cgroups': {
            'module': 'parsers.sosreport.cgroups',
            'icon': 'fas fa-chart-pie',
            'label': 'Control Groups',
            'sub_tabs': {
                'cgroups_cpu': {
                    'module': 'parsers.sosreport.cgroups_cpu',
                    'icon': 'fas fa-microchip',
                    'label': 'CPU Accounting'
                },
                'cgroups_memory': {
                    'module': 'parsers.sosreport.cgroups_memory',
                    'icon': 'fas fa-gauge-high',
                    'label': 'Memory Accounting'
                },
            }
        },
        'network': {
            'module': 'parsers.sosreport.network',
            'icon': 'fas fa-network-wired',
            'label': 'Network',
            'sub_tabs': {
                'network_stats': {
                    'module': 'parsers.sosreport.network_stats',
                    'icon': 'fas fa-chart-line',
                    'label': ' Network Interface Statistics'
                },
                'network_flow': {
                    'module': 'parsers.sosreport.network_flow',
                    'icon': 'fas fa-diagram-project',
                    'label': 'Flow Visualization'
                },
                'network_config': {
                    'module': 'parsers.sosreport.network_config',
                    'icon': 'fas fa-sliders',
                    'label': 'Network Configuration'
                },
                # every socket of the host (ss / netstat): states, processes, peers, what listens where
                'network_connections': {
                    'module': 'parsers.sosreport.network_connections',
                    'icon': 'fas fa-ethernet',
                    'label': 'Connections'
                },
            }
        },
        'sar': {
            'module': 'parsers.sosreport.sar',
            'icon': 'fas fa-chart-bar',
            'label': 'System Activity Report',
            'sub_tabs': {
                'sar_cpu': {
                    'module': 'parsers.sosreport.sar_cpu',
                    'icon': 'fas fa-microchip',
                    'label': 'CPU Usage'
                },
                'sar_memory': {
                    'module': 'parsers.sosreport.sar_memory',
                    'icon': 'fas fa-memory',
                    'label': 'Memory Usage'
                },
                'sar_network': {
                    'module': 'parsers.sosreport.sar_network',
                    'icon': 'fas fa-network-wired',
                    'label': 'Network Usage'
                },
                'sar_disk': {
                    'module': 'parsers.sosreport.sar_disk',
                    'icon': 'fas fa-hard-drive',
                    'label': 'Disk Usage'
                },
            }
        },
        'kernel': {
            'module': 'parsers.sosreport.kernel',
            'icon': 'fas fa-microchip',
            'label': 'Kernel',
            'sub_tabs': {
                'kernel_stack_traces': {
                    'module': 'parsers.sosreport.kernel_stack_traces',
                    'icon': 'fas fa-triangle-exclamation',
                    'label': 'Stack Traces'
                },
                'kernel_hung_task': {
                    'module': 'parsers.sosreport.kernel_hung_task',
                    'icon': 'fas fa-hourglass-half',
                    'label': 'Hung Tasks'
                },
                'kernel_oom_killer': {
                    'module': 'parsers.sosreport.kernel_oom_killer',
                    'icon': 'fas fa-skull-crossbones',
                    'label': 'OOM Killer'
                },
                # can the host capture a crash dump, and did it: the service, the reservation, /var/crash
                # (parsers/sosreport/kernel_kdump.py)
                'kernel_kdump': {
                    'module': 'parsers.sosreport.kernel_kdump',
                    'icon': 'fas fa-box-archive',
                    'label': 'Kdump'
                },
            }
        },
        # signs of a compromise and dangerous configuration a sosreport can answer (parsers/sosreport/_seccheck.py):
        # every check once, then a page per area; all on the shared kinds page, evaluated when a page is opened
        'security': {
            'module': 'parsers.sosreport.security',
            'icon': 'fas fa-shield-halved',
            'label': 'Security',
            'sub_tabs': {
                'sec_checks': {
                    'module': 'parsers.sosreport.sec_checks',
                    'icon': 'fas fa-list-check',
                    'label': 'Security Checks'
                },
                'sec_logins': {
                    'module': 'parsers.sosreport.sec_logins',
                    'icon': 'fas fa-right-to-bracket',
                    'label': 'Logins & Accounts'
                },
                'sec_ssh': {
                    'module': 'parsers.sosreport.sec_ssh',
                    'icon': 'fas fa-key',
                    'label': 'SSH & Authentication'
                },
                'sec_persistence': {
                    'module': 'parsers.sosreport.sec_persistence',
                    'icon': 'fas fa-clock',
                    'label': 'Processes & Persistence'
                },
                # every scheduled job in every place one can be scheduled (cron, anacron, at, systemd timers), a row
                # each, with the checks J1-J10 (parsers/sosreport/sec_jobs.py)
                'sec_jobs': {
                    'module': 'parsers.sosreport.sec_jobs',
                    'icon': 'fas fa-calendar-days',
                    'label': 'Scheduled Jobs'
                },
                'sec_selinux': {
                    'module': 'parsers.sosreport.sec_selinux',
                    'icon': 'fas fa-lock',
                    'label': 'SELinux & Audit'
                },
                'sec_firewall': {
                    'module': 'parsers.sosreport.sec_firewall',
                    'icon': 'fas fa-globe',
                    'label': 'Firewall & Exposure'
                },
                # the TLS of the web servers and proxies whose configuration sos copies (httpd, nginx, HAProxy): the
                # checks T1-T3 (parsers/sosreport/sec_tls.py)
                'sec_tls': {
                    'module': 'parsers.sosreport.sec_tls',
                    'icon': 'fas fa-certificate',
                    'label': 'Web Server TLS'
                },
                # who probed the web server, from its own access logs: the checks W1 and W2
                # (parsers/sosreport/sec_web.py)
                'sec_web': {
                    'module': 'parsers.sosreport.sec_web',
                    'icon': 'fas fa-clipboard-list',
                    'label': 'Web Access Logs'
                },
                # a short, selected list of public issues (CVEs, bugs, bulletins), each checked against the report:
                # Affected, Mitigated, Not affected or Can't tell (parsers/_tracked/catalogue.py holds the entries
                # and their rules; parsers/sosreport/sec_tracked.py)
                'sec_tracked': {
                    'module': 'parsers.sosreport.sec_tracked',
                    'icon': 'fas fa-bug',
                    'label': 'Tracked Issues'
                },
            }
        },
        'log_collection': {
            'module': 'parsers.sosreport.log_collection',
            'icon': 'fas fa-bars-staggered',
            'label': 'Log Collection',
            'sub_tabs': {
                # The Log Viewer keeps its id: /load_tab and /get_tab_data
                # accept {"tab": "log_viewer"} as before (see _resolve_tab)
                'log_viewer': {
                    'module': 'parsers.sosreport.log_viewer',
                    'icon': 'fas fa-file-lines',
                    'label': 'Log Viewer'
                },
                # the lines per time bucket and what stands out in them (parsers/log_histogram.py), analysed on
                # demand through /log_histogram_stream; never part of the AI context (see AI_CONTEXT_EXCLUDED)
                'log_histogram': {
                    'module': 'parsers.sosreport.log_histogram',
                    'icon': 'fas fa-chart-column',
                    'label': 'Histogram'
                },
            }
        },
        'sos_report': {
            'module': 'parsers.sosreport.sos_report',
            'icon': 'fas fa-box',
            'label': 'Sos Report',
            'sub_tabs': {
                'blame': {
                    'module': 'parsers.sosreport.blame',
                    'icon': 'fas fa-chart-bar',
                    'label': 'Blame'
                },
            }
        },
    },
    'mustgather': {
        'system': {
            'module': 'parsers.mustgather.system',
            'icon': 'fas fa-circle-info',
            'label': 'Cluster',
            'sub_tabs': {
                'events': {
                  'module': 'parsers.mustgather.events',
                  'icon': 'fas fa-bell',
                  'label': 'Events'
                },
                'alerts': {
                    'module': 'parsers.mustgather.alerts',
                    'icon': 'fas fa-bell',
                    'label': 'Firing Alerts'
                },
                # etcd, kube-apiserver, kube-controller-manager and kube-scheduler: operator, revisions, pods, the etcd
                # members and the warnings of their logs
                'controlplane': {
                    'module': 'parsers.mustgather.controlplane',
                    'icon': 'fas fa-gauge-high',
                    'label': 'Control Plane'
                },
            },
        },
        'compute': {
            'module': 'parsers.mustgather.compute',
            'icon': 'fas fa-microchip',
            'label': 'Compute',
            'sub_tabs': {
                'nodes': {
                    'module': 'parsers.mustgather.nodes',
                    'icon': 'fas fa-server',
                    'label': 'Nodes'
                },
                'mcp': {
                    'module': 'parsers.mustgather.mcp',
                    'icon': 'fas fa-server',
                    'label': 'Machine Config Pools'
                },
            },
        },
        'workloads': {
            'module': 'parsers.mustgather.workloads',
            'icon': 'fas fa-gears',
            'label': 'Workloads',
            'sub_tabs': {
                'pod': {
                    'module': 'parsers.mustgather.pod',
                    'icon': 'fas fa-box',
                    'label': 'Pod'
                },
                'deployment': {
                    'module': 'parsers.mustgather.deployment',
                    'icon': 'fas fa-briefcase',
                    'label': 'Deployment'
                },
                'replicaset': {
                    'module': 'parsers.mustgather.replicaset',
                    'icon': 'fas fa-layer-group',
                    'label': 'Replica Set'
                },
                'daemonset': {
                    'module': 'parsers.mustgather.daemonset',
                    'icon': 'fas fa-cubes',
                    'label': 'Daemon Set'
                },
                'statefulset': {
                    'module': 'parsers.mustgather.statefulset',
                    'icon': 'fas fa-cube',
                    'label': 'Stateful Set'
                },
                'pdb': {
                    'module': 'parsers.mustgather.pdb',
                    'icon': 'fas fa-shield-halved',
                    'label': 'Pod Disruption Budget'
                },
                # where the OpenShift console lists them (Workloads > ConfigMaps); the records are masked by the
                # parser, /mustgather_configmap is the detail's Reveal (and the whole of a value the page cut)
                'configmap': {
                    'module': 'parsers.mustgather.configmap',
                    'icon': 'fas fa-sliders',
                    'label': 'Config Map'
                },
                # beside the config maps, as in the console (Workloads > Secrets): every value masked by the parser,
                # /mustgather_secret is the detail's Reveal
                'secret': {
                    'module': 'parsers.mustgather.secret',
                    'icon': 'fas fa-key',
                    'label': 'Secret'
                },
                # the Operator Lifecycle Manager's objects (operators.coreos.com), per namespace: what is installed
                # (a ClusterServiceVersion) and what keeps it up to date (a Subscription); labelled by their kind
                'clusterserviceversion': {
                    'module': 'parsers.mustgather.clusterserviceversion',
                    'icon': 'fas fa-puzzle-piece',
                    'label': 'ClusterServiceVersion'
                },
                'subscription': {
                    'module': 'parsers.mustgather.subscription',
                    'icon': 'fas fa-rss',
                    'label': 'Subscription'
                },
                # the rest of what OLM keeps per namespace: the plan a Subscription installs by, the catalogs it reads,
                # the group that scopes the operators of a namespace
                'installplan': {
                    'module': 'parsers.mustgather.installplan',
                    'icon': 'fas fa-clipboard-list',
                    'label': 'InstallPlan'
                },
                'catalogsource': {
                    'module': 'parsers.mustgather.catalogsource',
                    'icon': 'fas fa-book',
                    'label': 'CatalogSource'
                },
                'operatorgroup': {
                    'module': 'parsers.mustgather.operatorgroup',
                    'icon': 'fas fa-object-group',
                    'label': 'OperatorGroup'
                },
                # a namespace's batch work and its volume claims (the console: Workloads > Jobs / CronJobs; the claims
                # sit with the workloads that mount them, the cluster's volumes and classes under Storage)
                'job': {
                    'module': 'parsers.mustgather.job',
                    'icon': 'fas fa-list-check',
                    'label': 'Job'
                },
                'cronjob': {
                    'module': 'parsers.mustgather.cronjob',
                    'icon': 'fas fa-clock',
                    'label': 'CronJob'
                },
                'persistentvolumeclaim': {
                    'module': 'parsers.mustgather.persistentvolumeclaim',
                    'icon': 'fas fa-hard-drive',
                    'label': 'PersistentVolumeClaim'
                },
                # what a pod may ask for: every SCC with its settings and the pods admitted under it - a list, not a
                # judgement (Security > SCC & Admission judges the same objects and links here). The label is the
                # abbreviation, as in 'SCC & Admission': the kind's name is too long for the sidebar; 'title' is the
                # full name, shown on hover over the sidebar entry and the page heading
                'securitycontextconstraints': {
                    'module': 'parsers.mustgather.securitycontextconstraints',
                    'icon': 'fas fa-user-lock',
                    'label': 'SCC',
                    'title': 'SecurityContextConstraints'
                },
            }
        },
        # The cluster-scoped storage kinds (a namespace's claims are under Workloads)
        'storage': {
            'module': 'parsers.mustgather.storage',
            'icon': 'fas fa-database',
            'label': 'Storage',
            'sub_tabs': {
                'persistentvolume': {
                    'module': 'parsers.mustgather.persistentvolume',
                    'icon': 'fas fa-hard-drive',
                    'label': 'PersistentVolume'
                },
                'storageclass': {
                    'module': 'parsers.mustgather.storageclass',
                    'icon': 'fas fa-layer-group',
                    'label': 'StorageClass'
                },
            }
        },
        'security': {
            'module': 'parsers.mustgather.security',
            'icon': 'fas fa-shield-halved',
            'label': 'Security & Certificates',
            'sub_tabs': {
                # the security checks a must-gather answers (parsers/mustgather/_seccheck.py: the StackRox / ACS workload
                # policies and the cluster checks beside them), every check once, then a page per area; all on the shared
                # kinds page
                'sec_checks': {
                    'module': 'parsers.mustgather.sec_checks',
                    'icon': 'fas fa-list-check',
                    'label': 'Security Checks'
                },
                'sec_workloads': {
                    'module': 'parsers.mustgather.sec_workloads',
                    'icon': 'fas fa-user-shield',
                    'label': 'Workload Security'
                },
                'sec_network': {
                    'module': 'parsers.mustgather.sec_network',
                    'icon': 'fas fa-globe',
                    'label': 'Network Exposure'
                },
                'sec_auth': {
                    'module': 'parsers.mustgather.sec_auth',
                    'icon': 'fas fa-user-check',
                    'label': 'Authentication'
                },
                'sec_apiserver': {
                    'module': 'parsers.mustgather.sec_apiserver',
                    'icon': 'fas fa-lock',
                    'label': 'API Server & Encryption'
                },
                'sec_images': {
                    'module': 'parsers.mustgather.sec_images',
                    'icon': 'fas fa-box-archive',
                    'label': 'Image Policy'
                },
                'sec_admission': {
                    'module': 'parsers.mustgather.sec_admission',
                    'icon': 'fas fa-shield-halved',
                    'label': 'SCC & Admission'
                },
                'sec_secrets': {
                    'module': 'parsers.mustgather.sec_secrets',
                    'icon': 'fas fa-file-shield',
                    'label': 'Secrets & Config'
                },
                'sec_rbac': {
                    'module': 'parsers.mustgather.sec_rbac',
                    'icon': 'fas fa-users',
                    'label': 'RBAC'
                },
                'sec_nodes': {
                    'module': 'parsers.mustgather.sec_nodes',
                    'icon': 'fas fa-screwdriver-wrench',
                    'label': 'Node Configuration'
                },
                # a short, selected list of public issues (CVEs, bugs, bulletins), each checked against the gather
                # (parsers/_tracked/catalogue.py; parsers/mustgather/sec_tracked.py)
                'sec_tracked': {
                    'module': 'parsers.mustgather.sec_tracked',
                    'icon': 'fas fa-bug',
                    'label': 'Tracked Issues'
                },
                'csr': {
                    'module': 'parsers.mustgather.csr',
                    'icon': 'fas fa-certificate',
                    'label': 'Certificate Signing Requests'
                },
                'tls_secrets': {
                    'module': 'parsers.mustgather.tls_secrets',
                    'icon': 'fas fa-lock',
                    'label': 'TLS Secret Expiration'
                },
            }
        },
        # How workloads are reached (Service, Route, Ingress) and the node network: the kubernetes-nmstate objects
        # (policies, enactments, node states)
        'network': {
            'module': 'parsers.mustgather.network',
            'icon': 'fas fa-network-wired',
            'label': 'Network',
            'sub_tabs': {
                # how a workload is reached, as in the console's Networking: Services (with their endpoints), Routes, Ingresses
                'service': {
                    'module': 'parsers.mustgather.service',
                    'icon': 'fas fa-diagram-project',
                    'label': 'Service'
                },
                'route': {
                    'module': 'parsers.mustgather.route',
                    'icon': 'fas fa-route',
                    'label': 'Route'
                },
                'ingress': {
                    'module': 'parsers.mustgather.ingress',
                    'icon': 'fas fa-right-to-bracket',
                    'label': 'Ingress'
                },
                'nmstate': {
                    'module': 'parsers.mustgather.nmstate',
                    'icon': 'fas fa-ethernet',
                    'label': 'Node Network Config (NNCP)'
                },
            }
        },
        # The API audit logs (audit_logs/): one page, an explorer over every event
        'audit': {
            'module': 'parsers.mustgather.audit',
            'icon': 'fas fa-shield-halved',
            'label': 'Audit'
        },
        # Last on purpose: the sizes of what the must-gather holds; the Log Viewer under it as in a sosreport (the
        # shared viewer, tabs/_log_view.html, over the container, host service and node logs). A deep link
        # {"tab": "log_viewer"} resolves to the group (_resolve_tab); {"tab": "log_collection"} opens the group page.
        'log_collection': {
            'module': 'parsers.mustgather.log_collection',
            'icon': 'fas fa-bars-staggered',
            'label': 'Log Collection',
            'sub_tabs': {
                'log_viewer': {
                    'module': 'parsers.mustgather.log_viewer',
                    'icon': 'fas fa-file-lines',
                    'label': 'Log Viewer'
                },
                'log_histogram': {
                    'module': 'parsers.mustgather.log_histogram',
                    'icon': 'fas fa-chart-column',
                    'label': 'Histogram'
                },
            }
        },
    }
}


def tabs_metadata_of(report_type):
    """The sidebar of a report type, as / and /get_tabs answer it: every group with its tabs - the id (tab_name), the
    icon, the label, and for a tab whose label is an abbreviation the full name as `title` (absent otherwise: the hover
    text of the sidebar entry and of the page heading)."""
    out = []
    for tab, tab_info in PARSERS[report_type].items():
        out.append({
            'tab_name': tab,
            'icon': tab_info.get('icon', ''),
            'label': tab_info.get('label', tab.capitalize()),
            'has_sub_tabs': 'sub_tabs' in tab_info,
            'sub_tabs': [{
                'tab_name': sub_tab,
                'icon': sub_tab_info.get('icon', ''),
                'label': sub_tab_info.get('label', sub_tab.capitalize()),
                **({'title': sub_tab_info['title']} if sub_tab_info.get('title') else {}),
            } for sub_tab, sub_tab_info in tab_info.get('sub_tabs', {}).items()],
        })
    return out


def _report_directory(raw):
    """
    Resolve a directory the client sent (see backend/reports_root.py: in the
    container only the reports volume is browsable). Returns (path, None)
    or (None, refusal-response).
    """
    from reports_root import ReportsRootError, resolve_directory
    if not raw or not isinstance(raw, str):
        return None, (jsonify({"error": "Invalid directory path."}), 400)
    try:
        resolved = resolve_directory(raw)
    except ReportsRootError as exc:
        return None, (jsonify({"error": str(exc)}), 403)
    if not os.path.isdir(resolved):
        return None, (jsonify({"error": "Invalid directory path."}), 400)
    # from here on the parsers read this report and nothing a link of it points to outside (parsers/reportfs.py)
    from parsers import reportfs
    reportfs.enter(resolved)
    return resolved, None


@log_viewer.before_request
def _no_report_yet():
    """A Diagnostics request reads no report file until _report_directory() has resolved its directory: the scope
    of the report parsers (parsers/reportfs.py) starts empty, so nothing is left over from the request this thread
    served before."""
    from parsers import reportfs
    reportfs.deny()


@log_viewer.teardown_request
def _report_done(exc=None):
    """The request is over: its report scope ends with it (a streamed answer, which reads after this, enters the
    report again in its generator)."""
    from parsers import reportfs
    reportfs.leave()


@log_viewer.route("/", methods=["GET", "POST"])
def index():
    session.pop('report_type', None)
    session.pop('uploaded_dir', None)
    parsed_cache.clear()

    context = {}
    if request.method == "POST":
        report_type = request.form['report_type']
        uploaded_dir, refusal = _report_directory(request.form.get('directory'))

        if refusal:
            context['error'] = "Invalid directory path."
            return render_template("index.html", **context)

        session['report_type'] = report_type
        session['uploaded_dir'] = uploaded_dir

        tabs_metadata = tabs_metadata_of(report_type)

        return render_template("layout.html",
                               tabs=tabs_metadata,
                               report_type=report_type,
                               uploaded_dir=uploaded_dir)

    return render_template("index.html")


@log_viewer.route("/list_reports", methods=["POST"])
def list_reports():
    """List available mustgather and sosreport directories in specified folder"""
    try:
        # Get directory from request, default to Downloads
        data = request.json or {}
        from reports_root import ReportsRootError, default_directory, resolve_directory
        directory = data.get('directory') or default_directory()

        # "Downloads" (a bare name) is relative to the home directory - or to
        # the reports root when one is configured, which is also the only
        # tree that may be listed then.
        try:
            target_dir = resolve_directory(directory)
        except ReportsRootError as exc:
            return jsonify({"error": str(exc), "reports": []}), 403

        if not os.path.isdir(target_dir):
            return jsonify({"reports": []})

        reports = []

        # Scan target directory for report directories
        try:
            for item in os.listdir(target_dir):
                item_path = os.path.join(target_dir, item)

                # Only include directories
                if not os.path.isdir(item_path):
                    continue

                # Determine report type based on directory name patterns
                report_type = None
                if 'sosreport' in item.lower():
                    report_type = 'sosreport'
                elif 'must-gather' in item.lower() or 'mustgather' in item.lower() or item.lower().startswith('inspect'):
                    report_type = 'mustgather'

                if report_type:
                    # Get directory stats
                    stat_info = os.stat(item_path)

                    reports.append({
                        'name': item,
                        'path': item_path,
                        'type': report_type,
                        'modified': stat_info.st_mtime
                    })
        except Exception as e:
            print(f"Error scanning {target_dir} directory: {e}")

        # Sort by modification time (newest first)
        reports.sort(key=lambda x: x['modified'], reverse=True)

        return jsonify({"reports": reports})

    except Exception as e:
        return jsonify({"error": client_error(e, "Could not list the reports", "Log Viewer"), "reports": []}), 500


@log_viewer.app_template_filter('wbr')
def wbr_filter(value):
    """A break opportunity (<wbr>) after / . _ : = in an identifier (a path, an image reference, a namespace/name),
    so a wrapped table cell breaks at a readable place rather than mid-word; the value is escaped first."""
    import re
    from markupsafe import Markup, escape
    text = str(escape('' if value is None else value))
    return Markup(re.sub(r'([/._:=])(?=\S)', r'\1<wbr>', text))


@log_viewer.route("/get_tabs", methods=["POST"])
def get_tabs():
    """Get tab metadata for a given report type and directory"""
    report_type = request.json.get("report_type")
    directory = request.json.get("directory")

    if not report_type or not directory:
        return jsonify({"error": "Missing report_type or directory"}), 400

    directory, refusal = _report_directory(directory)
    if refusal:
        return refusal

    if report_type not in PARSERS:
        return jsonify({"error": f"Unknown report type: {report_type}"}), 400

    # Clear cache for any previously loaded directories to prevent stale data
    # Keep only cache entries for the current directory
    keys_to_remove = [key for key in parsed_cache.keys() if not key.startswith(f"{directory}:")]
    for key in keys_to_remove:
        del parsed_cache[key]

    tabs_metadata = tabs_metadata_of(report_type)

    return jsonify({
        "tabs": tabs_metadata,
        "report_type": report_type,
        "directory": directory
    })


def _resolve_tab(report_type, tab, sub_tab):
    """A sub-tab asked for by its own id ({"tab": "log_viewer"}, the way
    deep links and older callers address the Log Viewer since it moved
    under Log Collection) resolves to its group: (group, sub_tab).
    Anything else comes back unchanged."""
    groups = PARSERS.get(report_type) or {}
    if tab in groups or sub_tab or not tab:
        return tab, sub_tab
    for group, info in groups.items():
        if tab in (info.get('sub_tabs') or {}):
            return group, tab
    return tab, sub_tab


@log_viewer.route("/load_tab", methods=["POST"])
def load_tab():
    report_type = request.json.get("report_type")
    tab, sub_tab = _resolve_tab(report_type, request.json.get("tab"), request.json.get("sub_tab"))
    uploaded_dir = request.json.get("directory")

    uploaded_dir, refusal = _report_directory(uploaded_dir)
    if refusal:
        return refusal

    cache_key = f"{uploaded_dir}:{report_type}:{tab}:{sub_tab if sub_tab else 'main'}"

    if sub_tab:
        template = f"tabs/{report_type}_{sub_tab}.html"
    else:
        template = f"tabs/{report_type}_{tab}.html"

    # the parser module (needed on a cache hit too: the Findings strip is read from it)
    if sub_tab:
        module_path = PARSERS[report_type][tab]['sub_tabs'][sub_tab]['module']
    else:
        module_path = PARSERS[report_type][tab]['module']

    if cache_key in parsed_cache:
        data = parsed_cache[cache_key]
    else:
        try:
            module = importlib.import_module(module_path)
            data = module.parse(uploaded_dir)

            parsed_cache[cache_key] = data

        except Exception as e:
            return jsonify({"error": client_error(e, "Could not read this part of the report", "Log Viewer")}), 500

    html = render_template(template, data=data, directory=uploaded_dir, findings=_findings_for(cache_key, module_path, uploaded_dir, data))
    return jsonify({"html": html})


def _findings_for(cache_key, module_path, directory, data):
    """The Findings strip of a tab (parsers/findings.py): the parser's findings(directory) when it defines one (the
    SAR tabs, whose parse() result is the chart's data keyed by day), else the `findings` list in the parsed data.
    Cached next to the parsed data."""
    key = cache_key + ':findings'
    if key in parsed_cache:
        return parsed_cache[key]
    items = []
    try:
        module = importlib.import_module(module_path)
        if hasattr(module, 'findings'):
            items = module.findings(directory) or []
        elif isinstance(data, dict):
            items = data.get('findings') or []
    except Exception:  # noqa: BLE001 - a findings error never takes the page down
        items = []
    parsed_cache[key] = items
    return items


@log_viewer.route("/audit_event_body", methods=["POST"])
def audit_event_body():
    """The unmasked request or response body of one sampled audit event
    (the Audit pages' per-event Reveal). Served from the scan's in-memory
    store only, never from a page's HTML; the directory goes through the
    same containment as every tab."""
    data = request.json or {}
    directory, refusal = _report_directory(data.get("directory"))
    if refusal:
        return refusal
    part = data.get("part")
    if part not in ("request", "response"):
        return jsonify({"error": "part must be request or response"}), 400
    from parsers.mustgather import audit_logs
    text = audit_logs.body(directory, str(data.get("audit_id") or ""), part)
    if text is None:
        return jsonify({"error": "no such sampled event body"}), 404
    return jsonify({"body": text})


@log_viewer.route("/mustgather_configmap", methods=["POST"])
def mustgather_configmap():
    """One ConfigMap of a must-gather again, for the two things its detail page (Workloads > Config Map) does not
    have in the page's own data: the whole of a value the page cut, and - only for the page's explicit Reveal
    ("reveal": true) - the values under credential-like keys, which are masked everywhere else
    (parsers/mustgather/configmap.py, the audit_bodies convention) and are never in a tab's HTML or in
    /get_tab_data. The detail itself opens from the page's data, like every Workloads detail. The directory goes
    through the same containment as every tab; namespace and name are looked up in the scan's index, never joined
    into a path."""
    from parsers.mustgather import configmap
    return _keyed_object(configmap, "config map")


@log_viewer.route("/mustgather_secret", methods=["POST"])
def mustgather_secret():
    """One Secret of a must-gather again, for its detail page's explicit Reveal (Workloads > Secret): with
    "reveal": true the values decoded (text as text, anything else as its size); without it the record the page
    already has, every value masked (parsers/mustgather/secret.py). The values are never in a tab's HTML or in
    /get_tab_data. Containment and lookup as for a config map."""
    from parsers.mustgather import secret
    return _keyed_object(secret, "secret")


@log_viewer.route("/sosreport_open_files", methods=["POST"])
def sosreport_open_files():
    """One page of a sosreport's lsof listing (System > Open Files): the rows of the page's Open files view, sorted,
    searched and filtered by the parser's own store (parsers/sosreport/open_files.py), so the page never holds the
    whole listing. The directory goes through the same containment as every tab; every other field of the request
    is validated by the parser and reaches its SQL as a bound parameter."""
    data = request.json or {}
    directory, refusal = _report_directory(data.get("directory"))
    if refusal:
        return refusal
    from parsers.sosreport import open_files
    try:
        return jsonify(open_files.rows(directory, data))
    except Exception:  # noqa: BLE001 - a readable reason, never the raw exception
        return jsonify({"error": "the lsof listing could not be read"}), 500


def _keyed_object(module, noun):
    """The answer of /mustgather_configmap and /mustgather_secret: module.detail_of(directory, namespace, name,
    reveal) for a directory inside the reports' root; only the boolean true reveals."""
    data = request.json or {}
    directory, refusal = _report_directory(data.get("directory"))
    if refusal:
        return refusal
    namespace, name = data.get("namespace"), data.get("name")
    if not isinstance(namespace, str) or not isinstance(name, str) or not namespace or not name or len(namespace) > 253 or len(name) > 253:
        return jsonify({"error": "namespace and name are required"}), 400
    try:
        record = module.detail_of(directory, namespace, name, reveal=data.get("reveal") is True)
    except Exception as e:  # noqa: BLE001 - a readable reason, never the raw exception
        from parsers.mustgather._common import reason_of
        return jsonify({"error": reason_of(e)}), 500
    if record is None:
        return jsonify({"error": f"no such {noun} in this must-gather"}), 404
    return jsonify(record)


@log_viewer.route("/audit_events_search", methods=["POST"])
def audit_events_search():
    """Audit > Events: the on-demand search over the audit files
    (parsers/mustgather/audit_search.py). The directory goes through the
    same containment as every tab; the query is validated field by field
    (plain substrings, known verbs, a status class or code, a time range,
    a limit up to 1000, a cursor from an earlier answer) and a bad one is
    a 400; the events come back masked."""
    data = request.json if isinstance(request.json, dict) else {}
    directory, refusal = _report_directory(data.get("directory"))
    if refusal:
        return refusal
    from parsers.mustgather import audit_search
    raw = data.get("query") if isinstance(data.get("query"), dict) else {k: v for k, v in data.items() if k != "directory"}
    base_day, first_ts = audit_search.capture_bounds(directory)
    query, error = audit_search.validate(raw, base_day, first_ts)
    if error:
        return jsonify({"error": error}), 400
    result = audit_search.search(directory, query)
    if not result.get("ok"):
        return jsonify(result), 429 if result.get("error") == "busy" else 409
    return jsonify(result)


@log_viewer.route("/audit_events_cancel", methods=["POST"])
def audit_events_cancel():
    """Audit > Events: the page's Cancel button. Stops the directory's running
    search (what a newer search for the same directory does by itself): the
    scan raises out at its next check and answers cancelled, which the page
    has already dropped. The directory goes through the same containment."""
    data = request.json if isinstance(request.json, dict) else {}
    directory, refusal = _report_directory(data.get("directory"))
    if refusal:
        return refusal
    from parsers.mustgather import audit_search
    audit_search.cancel(directory)
    return jsonify({"ok": True})


@log_viewer.route("/mustgather_log_search", methods=["POST"])
def mustgather_log_search():
    """The must-gather Log Viewer's paged search (parsers/mustgather/log_viewer.py): one page of rows from the
    selected logs (only files the gather lists, inside its directory) for the date range and the optional terms,
    with the cursor to continue from; a bad request is a 400, a cancelled one (a newer search over the same gather,
    or /mustgather_log_cancel) a 409."""
    data = request.json if isinstance(request.json, dict) else {}
    directory, refusal = _report_directory(data.get("directory"))
    if refusal:
        return refusal
    from parsers.mustgather import log_viewer as mg_log_viewer
    query, error = mg_log_viewer.validate(data, directory)
    if error:
        return jsonify({"error": error}), 400
    result = mg_log_viewer.search(directory, query)
    if not result.get("ok"):
        return jsonify(result), 409
    return jsonify(result)


@log_viewer.route("/mustgather_log_date_range", methods=["POST"])
def mustgather_log_date_range():
    """The must-gather Log Viewer's Get Date Range: the earliest and latest timestamps of the selected logs (the head
    and tail of each, every line format the search knows, .gz included), and which of them carry no timestamps at
    all - those are listed, never an error. Only logs the gather lists, inside its directory."""
    data = request.json if isinstance(request.json, dict) else {}
    directory, refusal = _report_directory(data.get("directory"))
    if refusal:
        return refusal
    from parsers.mustgather import log_viewer as mg_log_viewer
    paths = data.get("paths") or data.get("log_paths") or []
    chosen, error = mg_log_viewer.chosen_sources(paths, directory)
    if error:
        return jsonify({"error": error}), 400
    return jsonify(mg_log_viewer.date_range(directory, chosen))


@log_viewer.route("/mustgather_log_cancel", methods=["POST"])
def mustgather_log_cancel():
    """The must-gather Log Viewer's Abort: stops the gather's running search page."""
    data = request.json if isinstance(request.json, dict) else {}
    directory, refusal = _report_directory(data.get("directory"))
    if refusal:
        return refusal
    from parsers.mustgather import log_viewer as mg_log_viewer
    mg_log_viewer.cancel(directory)
    return jsonify({"ok": True})


# ---------------------------------------------------------------- Log Collection > Histogram

# The adapters of the Histogram (parsers/log_histogram.py is the engine): the sources a report lists and the check
# that the selected paths are among them, inside the report
HISTOGRAM_ADAPTERS = {'sosreport': 'parsers.sosreport.log_histogram', 'mustgather': 'parsers.mustgather.log_histogram'}
HISTOGRAM_CACHE_PER_REPORT = 6   # analyses kept per open report (a selection and a window each)


def _histogram_index_key(directory, analysis_id):
    return f"{directory}:log_histogram_index:{analysis_id}"


def _histogram_cache_put(directory, key, result, index=None):
    """Keep the analysis next to the report's parsed data (parsed_cache: dropped when another report opens), at
    most HISTOGRAM_CACHE_PER_REPORT per report, the oldest out first - and with it its index (the engine's
    WindowIndex, never sent to the page: /log_histogram_window counts a bar's messages from it), which goes when its
    analysis goes."""
    prefix = f"{directory}:log_histogram:"
    mine = [k for k in parsed_cache if k.startswith(prefix)]
    for k in mine[:max(0, len(mine) - HISTOGRAM_CACHE_PER_REPORT + 1)]:
        del parsed_cache[k]
        parsed_cache.pop(_histogram_index_key(directory, k[len(prefix):]), None)
    parsed_cache[key] = result
    if index is not None:
        parsed_cache[_histogram_index_key(directory, key[len(prefix):])] = index


@log_viewer.route("/log_histogram_stream", methods=["POST"])
def log_histogram_stream():
    """Log Collection > Histogram: the analysis of the selected logs for the selected window, as Server-Sent Events -
    {"progress": {done, total}} while it runs, then {"result": {...}} (or {"cancelled": true} / {"error": ...}). The
    directory goes through the same containment as every tab; only logs the report lists, inside it, are read; the
    window is two ISO timestamps (minutes) or none. The result is cached per report, selection (with the files'
    sizes and mtimes) and window; its "id" names it to /log_histogram_window. A newer analysis of the same report,
    /log_histogram_cancel, or the page going away stops the running one (its worker processes are terminated)."""
    from flask import Response, stream_with_context
    import hashlib
    import json
    import queue
    import threading
    from datetime import datetime

    data = request.json if isinstance(request.json, dict) else {}
    directory, refusal = _report_directory(data.get("directory"))
    if refusal:
        return refusal
    report_type = data.get("report_type")
    if report_type not in HISTOGRAM_ADAPTERS:
        return jsonify({"error": "report_type must be sosreport or mustgather"}), 400
    adapter = importlib.import_module(HISTOGRAM_ADAPTERS[report_type])
    paths = data.get("paths") if data.get("paths") is not None else data.get("log_paths")
    sources, error = adapter.sources_for(directory, paths)
    if error:
        return jsonify({"error": error}), 400
    # the window to the time of day, both ends inclusive (parsers/log_window.py: the rule and the time zone); the
    # engine counts in minutes and checks the seconds of the window's first and last minute
    from parsers import log_window
    try:
        start, end = log_window.parse(data.get("start"), data.get("end"))
    except log_window.InvalidWindow as e:
        return jsonify({"error": str(e)}), 400

    from parsers import log_histogram as engine
    from parsers import parallel

    signature = []
    for s in sources:
        try:
            st = os.stat(s["path"])
            signature.append([s["path"], st.st_size, int(st.st_mtime)])
        except OSError:
            signature.append([s["path"], None, None])
    digest = hashlib.sha256(json.dumps([report_type, signature, start and start.isoformat(), end and end.isoformat()]).encode()).hexdigest()[:24]
    cache_key = f"{directory}:log_histogram:{digest}"
    items = engine.plan_items(sources, start, end)
    token = engine.begin(directory)   # a running analysis of this report stops

    def event(obj):
        return f"data: {json.dumps(obj)}\n\n"

    def generate():
        cached = parsed_cache.get(cache_key)
        if cached is not None:
            yield event({"result": dict(cached, cached=True)})
            return
        q = queue.Queue()

        def work():
            try:
                keep = {}
                res = engine.analyse(items, start, end, cancelled=engine.checker(directory, token),
                                     progress=lambda done, total: q.put(("progress", done, total)),
                                     all_links=[s["link"] for s in sources], keep=keep)
                res["id"] = digest   # the name of this analysis: /log_histogram_window counts a bar of it
                q.put(("result", res, keep.get("index")))
            except parallel.Cancelled:
                q.put(("cancelled",))
            except Exception as e:  # noqa: BLE001 - the page shows the message; the server keeps running
                q.put(("error", client_error(e, "The histogram analysis failed", "Histogram")))

        # the thread reads the report for this request: it keeps the request's report scope (parsers/reportfs.py)
        from parsers import reportfs
        reportfs.enter(directory)
        threading.Thread(target=reportfs.bind(work), name="log-histogram", daemon=True).start()
        reportfs.leave()   # the thread has its copy; the stream itself reads nothing
        finished = False
        try:
            yield event({"progress": {"done": 0, "total": len(items), "files": len(sources)}})
            while True:
                try:
                    msg = q.get(timeout=1.0)
                except queue.Empty:
                    yield ": waiting\n\n"   # a comment line: keeps the stream (and a proxy) from idling out
                    continue
                if msg[0] == "progress":
                    yield event({"progress": {"done": msg[1], "total": msg[2], "files": len(sources)}})
                    continue
                finished = True
                if msg[0] == "result":
                    _histogram_cache_put(directory, cache_key, msg[1], msg[2])
                    yield event({"result": msg[1]})
                elif msg[0] == "cancelled":
                    yield event({"cancelled": True})
                else:
                    yield event({"error": msg[1]})
                return
        finally:
            if not finished and engine.is_current(directory, token):
                engine.cancel(directory)   # the page went away mid-way: the workers stop

    return Response(stream_with_context(generate()), mimetype="text/event-stream",
                    headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@log_viewer.route("/log_histogram_window", methods=["POST"])
def log_histogram_window():
    """Log Collection > Histogram: a click on a bar of the chart - the messages, the busiest sources and the lines by
    level of the bars that start in [from, to) (ISO minutes, the end exclusive) of the analysis "id" (the result of
    /log_histogram_stream names itself), counted from the index kept with that analysis (the engine's window()):
    every template of the analysis, not the thousand of its result. No file is read. An analysis the cache no
    longer holds (another report was opened, or newer analyses pushed it out) answers 410: the page says to
    analyze again."""
    import re
    from datetime import datetime

    data = request.json if isinstance(request.json, dict) else {}
    directory, refusal = _report_directory(data.get("directory"))
    if refusal:
        return refusal
    analysis_id = data.get("id")
    if not isinstance(analysis_id, str) or not re.fullmatch(r"[0-9a-f]{24}", analysis_id):
        return jsonify({"error": "id must be the id of an analysis"}), 400
    stamps = []
    for name in ("from", "to"):
        value = data.get(name)
        try:
            if not isinstance(value, str) or len(value) != 16:
                raise ValueError(name)
            stamps.append(datetime.strptime(value, "%Y-%m-%dT%H:%M"))
        except ValueError:
            return jsonify({"error": "from and to must be times to the minute (YYYY-MM-DDTHH:MM)"}), 400
    if stamps[1] <= stamps[0]:
        return jsonify({"error": "to must be after from"}), 400
    index = parsed_cache.get(_histogram_index_key(directory, analysis_id))
    if index is None:
        return jsonify({"error": "This analysis is no longer held. Click Analyze again, then the bar.", "expired": True}), 410
    from parsers import log_histogram as engine
    return jsonify(engine.window(index, engine.minute_of(stamps[0]), engine.minute_of(stamps[1])))


@log_viewer.route("/log_histogram_cancel", methods=["POST"])
def log_histogram_cancel():
    """Log Collection > Histogram: the page's Cancel - the report's running analysis stops."""
    data = request.json if isinstance(request.json, dict) else {}
    directory, refusal = _report_directory(data.get("directory"))
    if refusal:
        return refusal
    from parsers import log_histogram as engine
    engine.cancel(directory)
    return jsonify({"ok": True})


# The tabs whose data never goes to /get_tab_data (the AI context): the Histogram's rows carry raw log lines
AI_CONTEXT_EXCLUDED = {("sosreport", "log_histogram"), ("mustgather", "log_histogram")}


@log_viewer.route("/get_tab_data", methods=["POST"])
def get_tab_data():
    """Get raw JSON data for a tab (for AI context)"""
    report_type = request.json.get("report_type")
    tab, sub_tab = _resolve_tab(report_type, request.json.get("tab"), request.json.get("sub_tab"))
    uploaded_dir = request.json.get("directory")

    uploaded_dir, refusal = _report_directory(uploaded_dir)
    if refusal:
        return refusal

    if (report_type, sub_tab or tab) in AI_CONTEXT_EXCLUDED:
        return jsonify({"data": None, "excluded": "this tab's data is not shared as AI context"})

    cache_key = f"{uploaded_dir}:{report_type}:{tab}:{sub_tab if sub_tab else 'main'}"

    # the parser module (needed on a cache hit too: the Findings strip is read from it)
    if sub_tab:
        module_path = PARSERS[report_type][tab]['sub_tabs'][sub_tab]['module']
    else:
        module_path = PARSERS[report_type][tab]['module']

    if cache_key in parsed_cache:
        data = parsed_cache[cache_key]
    else:
        try:
            module = importlib.import_module(module_path)
            data = module.parse(uploaded_dir)

            parsed_cache[cache_key] = data

        except Exception as e:
            return jsonify({"error": client_error(e, "Could not read this part of the report", "Log Viewer")}), 500

    # a parser may say what of its data is AI context (the Config Map tab: the rows without the objects' values)
    module = importlib.import_module(module_path)
    if hasattr(module, 'ai_context'):
        data = module.ai_context(data)

    # Return raw JSON data instead of rendered HTML
    return jsonify({"data": data})


def _paths_within(base_dir, paths):
    """Keep only the entries of `paths` that resolve INSIDE base_dir.

    Caller-supplied log paths are opened by the sosreport parsers, and these
    endpoints are reachable from the diagnostics iframe's proxied API
    allowlist - so every path is contained here before any file is opened
    (symlinks resolved via realpath so a link out of the report tree does
    not count as "inside"). Returned paths are the caller's own strings
    (with ~ expanded) so the parsers' path-based log-type detection sees the
    same values as before.
    """
    base = os.path.realpath(os.path.expanduser(base_dir))
    safe = []
    for candidate in paths or []:
        if not isinstance(candidate, str) or not candidate:
            continue
        expanded = os.path.expanduser(candidate)
        real = os.path.realpath(expanded)
        if real == base or real.startswith(base + os.sep):
            safe.append(expanded)
    return safe


# the generation of each report's running Log Viewer stream (parsers/parallel.Generation): a newer one cancels it
_LOG_STREAMS = None


def _log_streams():
    global _LOG_STREAMS
    if _LOG_STREAMS is None:
        from parsers import parallel
        _LOG_STREAMS = parallel.Generation()
    return _LOG_STREAMS


@log_viewer.route("/parse_log_viewer_stream", methods=["POST"])
def parse_log_viewer_stream():
    """Stream log entries progressively using Server-Sent Events"""
    from flask import Response, stream_with_context
    import json

    uploaded_dir = request.json.get("directory")
    start_date = request.json.get("start_date")
    end_date = request.json.get("end_date")
    log_paths = request.json.get("log_paths", [])
    # the filters applied while streaming (the viewer sends what its fields hold at Load Logs): plain substrings
    # over the row's text (parsers/log_query.row_text: every column, the timestamp as shown and as ISO) - `expr`,
    # the search field's tree (and / or / not), or the older lists: any of `query`, none of `exclude` - a level,
    # a process; never a pattern
    from parsers import log_query
    query, exclude = log_query.terms(request.json.get("query")), log_query.terms(request.json.get("exclude"))
    expr, expr_error = log_query.validate(request.json.get("expr"))
    if expr_error:
        return jsonify({"error": expr_error}), 400
    level = request.json.get("level") or ""
    process = request.json.get("process") or ""
    if query is None or exclude is None or not isinstance(level, str) or not isinstance(process, str) or len(process) > 300:
        return jsonify({"error": "a search term is not a string"}), 400
    if level and level not in ("critical", "error", "warning", "info", "debug", "other"):
        return jsonify({"error": "the level is not one of critical, error, warning, info, debug, other"}), 400
    filtered = bool(query or exclude or expr or level or process)

    uploaded_dir, refusal = _report_directory(uploaded_dir)
    if refusal:
        return refusal

    if not start_date or not end_date:
        return jsonify({"error": "Start and end dates are required."}), 400
    # the window to the time of day, both ends inclusive (parsers/log_window.py: the rule and the time zone)
    from parsers import log_window
    try:
        log_window.parse(start_date, end_date)
    except log_window.InvalidWindow as e:
        return jsonify({"error": str(e)}), 400

    # Only files inside the report directory may be opened
    log_paths = _paths_within(uploaded_dir, log_paths)

    def keep(e):
        if level and e.get("severity") != level:
            return False
        if process and e.get("process") != process:
            return False
        if (query or exclude or expr) and not log_query.keep(log_query.row_text(e), query, exclude, expr):
            return False
        return True

    # a newer load of the same report stops this one's worker processes (the page's Abort closes the stream too)
    token = _log_streams().begin(os.path.realpath(uploaded_dir))
    still_current = _log_streams().checker(os.path.realpath(uploaded_dir), token)

    def generate():
        try:
            from parsers import reportfs
            from parsers.sosreport import log_viewer

            reportfs.enter(uploaded_dir)   # the stream runs after the view returned: its reads stay in the report
            matched = 0
            # Stream entries as they're parsed (a large journal in worker processes: the same rows, in order)
            for chunk in log_viewer.parse_date_range_stream(uploaded_dir, start_date, end_date, log_paths, workers=None, cancelled=still_current):
                if filtered:
                    # every chunk, the closing one included: the matches so far count as the total, what was read
                    # stays as scanned; an emptied chunk mid-stream is not sent
                    chunk = dict(chunk)
                    chunk["scanned"] = chunk.get("total_count", 0)
                    chunk["entries"] = [e for e in chunk.get("entries") or [] if keep(e)]
                    matched += len(chunk["entries"])
                    chunk["total_count"] = matched
                    if not chunk["entries"] and not chunk.get("done"):
                        continue
                # Send chunk as SSE
                yield f"data: {json.dumps(chunk)}\n\n"

            # Send completion event
            yield f"data: {json.dumps({'done': True})}\n\n"

        except Exception as e:
            if type(e).__name__ == 'Cancelled':
                print("[Log Viewer Stream] Cancelled: a newer load of this report replaced it")
                return
            yield f"data: {json.dumps({'error': client_error(e, 'Could not load the logs', 'Log Viewer Stream')})}\n\n"
        finally:
            from parsers import reportfs
            reportfs.leave()

    return Response(stream_with_context(generate()), mimetype='text/event-stream')


@log_viewer.route("/parse_log_viewer_range", methods=["POST"])
def parse_log_viewer_range():
    """Parse log viewer with date range filter for performance (deprecated - use streaming)"""
    uploaded_dir = request.json.get("directory")
    start_date = request.json.get("start_date")
    end_date = request.json.get("end_date")
    log_paths = request.json.get("log_paths", [])
    limit = request.json.get("limit")  # Optional: for pagination
    offset = request.json.get("offset", 0)  # Optional: for pagination

    uploaded_dir, refusal = _report_directory(uploaded_dir)
    if refusal:
        return refusal

    # Only files inside the report directory may be opened
    log_paths = _paths_within(uploaded_dir, log_paths)

    if not start_date or not end_date:
        return jsonify({"error": "Start and end dates are required."}), 400
    # the window to the time of day, both ends inclusive (parsers/log_window.py: the rule and the time zone)
    from parsers import log_window
    try:
        log_window.parse(start_date, end_date)
    except log_window.InvalidWindow as e:
        return jsonify({"error": str(e)}), 400

    try:
        from parsers.sosreport import log_viewer
        data = log_viewer.parse_date_range(uploaded_dir, start_date, end_date, log_paths, limit, offset)
        return jsonify({"data": data})
    except Exception as e:
        return jsonify({"error": client_error(e, "Could not read the log entries of this date range", "Log Viewer")}), 500


@log_viewer.route("/get_log_date_range", methods=["POST"])
def get_log_date_range():
    """Get date range from selected log files"""
    uploaded_dir = request.json.get("directory")
    log_paths = request.json.get("log_paths", [])

    uploaded_dir, refusal = _report_directory(uploaded_dir)
    if refusal:
        return refusal

    if not log_paths:
        return jsonify({"error": "No log files selected."}), 400

    try:
        from parsers.sosreport import log_viewer

        min_date = None
        max_date = None

        # Security check - only paths that resolve inside the directory
        for log_path in _paths_within(uploaded_dir, log_paths):
            if os.path.exists(log_path):
                file_min, file_max, _ = log_viewer.extract_date_range(log_path)
                if file_min and file_max:
                    if min_date is None or file_min < min_date:
                        min_date = file_min
                    if max_date is None or file_max > max_date:
                        max_date = file_max

        if min_date and max_date:
            return jsonify({
                "date_range": {
                    "start": min_date.isoformat(),
                    "end": max_date.isoformat()
                }
            })
        else:
            return jsonify({"error": "Could not extract date range from selected files."}), 400

    except Exception as e:
        return jsonify({"error": client_error(e, "Could not get the date range of the logs", "Log Viewer")}), 500


@log_viewer.route("/parse_haproxy_log", methods=["POST"])
def parse_haproxy_log():
    """Parse a specific HAProxy log file on-demand"""
    uploaded_dir = request.json.get("directory")
    log_file = request.json.get("log_file")

    if not uploaded_dir or not log_file:
        return jsonify({"error": "Missing directory or log_file parameter"}), 400

    # log_file is a bare file name inside the haproxy log directory (or the
    # '__all__' sentinel) - never a path component that could escape it.
    if log_file != '__all__' and (
            not isinstance(log_file, str) or os.path.basename(log_file) != log_file
            or log_file in ('.', '..')):
        return jsonify({"error": "Invalid log_file parameter"}), 400

    uploaded_dir, refusal = _report_directory(uploaded_dir)
    if refusal:
        return refusal

    try:
        # Import haproxy parser
        from parsers.sosreport import haproxy

        log_dir = haproxy.haproxy_log_dir(uploaded_dir)   # the container layout, else a plain host's var/log
        log_data = haproxy.parse_haproxy_logs(log_dir, log_file)   # the parser dates the lines with the report's year

        if log_data:
            return jsonify({"data": log_data})
        else:
            return jsonify({"error": "Failed to parse log file"}), 500

    except Exception as e:
        return jsonify({"error": client_error(e, "Failed to parse log file", "Log Viewer")}), 500

